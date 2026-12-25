// 서버 자동 실행(PC 없이): 역할별 상태·켜기/끄기·지금 실행(가능/불가 409), 듀엣 루틴 cron 중복 방지.
// 외부 호출은 가짜 fetch만 쓴다(실제 Claude 루틴·토큰·네트워크 없음).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import worker from '../dist/server/index.js';

const site = 'https://ieum.example.invalid';
const sha = (s) => createHash('sha256').update(s).digest('hex');
const hex = (n) => randomBytes(n).toString('hex');
const now = () => Math.floor(Date.now() / 1000);
const owner = 'pk:owner';

function setup(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const f of fs.readdirSync('drizzle').filter((n) => n.endsWith('.sql')).sort())
    sql.exec(fs.readFileSync('drizzle/' + f, 'utf8'));
  const DB = {
    prepare(s) {
      const st = sql.prepare(s);
      const bind = (...a) => ({
        first: () => st.get(...a) ?? null,
        all: () => ({ results: st.all(...a) }),
        run: () => st.run(...a),
      });
      return { bind };
    },
    batch(list) {
      sql.exec('BEGIN');
      try {
        const out = list.map((s) => s.all());
        sql.exec('COMMIT');
        return out.map((r) => ({ ...r, success: true }));
      } catch (e) {
        sql.exec('ROLLBACK');
        throw e;
      }
    },
  };
  const env = { DB, IEUM_AUTH: 'passkey' };
  const token = hex(40);
  sql.prepare('INSERT INTO ieum_owner(id,owner) VALUES(1,?)').run(owner);
  sql.prepare('INSERT INTO ieum_owner_session(hash,created,expires,seen,stepup_at) VALUES(?,?,?,?,?)')
    .run(sha(token), now(), now() + 86400, now(), now());
  const call = (p, data) =>
    worker.fetch(new Request(site + '/api/' + p, {
      method: 'POST',
      headers: { Origin: site, 'Content-Type': 'application/json', Cookie: '__Host-ieum-owner=' + token },
      body: JSON.stringify(data),
    }), env);
  const api = async (p, data) => {
    const r = await call(p, data);
    const body = await r.json();
    assert.equal(r.status, 200, p + ' ' + JSON.stringify(body));
    return body;
  };
  const refused = async (p, data, pattern) => {
    const r = await call(p, data);
    const body = await r.json();
    assert.equal(r.status, 409, p + ' ' + JSON.stringify(body));
    if (pattern) assert.match(body.error, pattern);
    return body.error;
  };
  const tick = () => worker.scheduled({ cron: '*/5 * * * *' }, env, null);
  const count = (table, where = '1') => sql.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).get().n;
  return { sql, env, call, api, refused, tick, count };
}

test('자동 실행 상태 · 피클·뮤즈는 앱 조회(마지막·다음·지연), 서버에서 켜기·지금 실행은 409와 한국어 이유', async (t) => {
  const f = setup(t);
  const { roles } = await f.api('autorun', {});
  assert.deepEqual(Object.keys(roles), ['pickle', 'duet', 'muse', 'dots']);
  for (const role of ['pickle', 'muse']) {
    assert.equal(roles[role].mode, 'app_poll');
    assert.equal(roles[role].available, false);
    assert.equal(roles[role].last_run, null);
    assert.match(roles[role].note, /조회 기록이 아직 없습니다\. 예:/);
    assert.deepEqual(roles[role].log, []);
  }
  assert.equal(roles.duet.mode, 'none');
  assert.equal(roles.dots.mode, 'none');
  assert.equal(roles.dots.available, false);

  // 피클 앱 예약은 매일이 가장 짧다: 다음 조회 = 마지막 + 하루, 두 시간 전 조회도 지연 아님
  const at = now() - 7200;
  f.sql.prepare('INSERT INTO ieum_rest_poll(owner,role,digest,revision,issued_at,last_poll) VALUES(?,?,?,?,?,?)')
    .run(owner, 'pickle', hex(32), hex(20), at - 1000, at);
  let pickle = (await f.api('autorun', {})).roles.pickle;
  assert.deepEqual([pickle.enabled, pickle.last_run, pickle.next_run, pickle.late, pickle.interval_seconds], [true, at, at + 86400, false, 86400]);
  assert.match(pickle.note, /피클 앱이 하루 한 번 직접 조회합니다/);
  f.sql.prepare("INSERT INTO ieum_rest_native(owner,role,last_poll) VALUES(?,'muse',?)").run(owner, now() - 3600);
  const muse = (await f.api('autorun', {})).roles.muse;
  assert.equal(muse.late, true);
  assert.match(muse.note, /예상 조회 시각이 지났습니다/);

  for (const role of ['pickle', 'muse']) {
    await f.refused('autorunset', { role, enabled: false }, /앱이 직접 조회합니다/);
    await f.refused('autorunnow', { role }, /서버가 앱을 깨우거나/);
  }
  await f.refused('autorunnow', { role: 'duet' }, /루틴이 등록되지 않아/);
  await f.refused('autorunset', { role: 'duet', enabled: true }, /루틴이 등록되지 않았습니다/);
  await f.refused('autorunnow', { role: 'dots' }, /Workers AI 연결이 없어/);
  await f.refused('autorunset', { role: 'dots', enabled: true }, /Workers AI/);
  assert.equal((await f.call('autorunset', { role: 'owner', enabled: true })).status, 400);
  assert.equal((await f.call('autorunset', { role: 'dots', enabled: 'yes' })).status, 400);
  assert.equal((await f.call('autorun', { role: 'dots' })).status, 400);
});

test('정기 조회 지연 · 피클 앱은 26시간, PC가 맡으면 정한 간격을 기준으로 알린다', async (t) => {
  const f = setup(t);
  const polled = (role, ago, revision) => f.sql.prepare(`INSERT INTO ieum_rest_poll(owner,role,digest,revision,issued_at,last_poll) VALUES(?,?,?,?,?,?)
    ON CONFLICT(owner,role) DO UPDATE SET last_poll=excluded.last_poll`).run(owner, role, hex(32), revision, now() - 90000 * 2, now() - ago);
  const seen = async (role) => { const r = (await f.api('autorun', {})).roles[role]; return [r.interval_seconds, r.late, r.note]; };
  const pcKey = '00000000' + hex(16);
  for (const role of ['pickle', 'muse', 'dots']) polled(role, 93500, pcKey);
  assert.deepEqual((await seen('pickle')).slice(0, 2), [86400, false]);
  polled('pickle', 93700, pcKey);
  let [, late, note] = await seen('pickle');
  assert.equal(late, true);
  assert.match(note, /피클 앱의 예약 작업이 멈췄는지/);
  // 방금 연결해 아직 조회하지 않은 PC: 앱에 예약을 만들라고 하지 않는다
  const g = setup(t);
  g.sql.prepare('INSERT INTO ieum_rest_poll(owner,role,digest,revision,issued_at) VALUES(?,?,?,?,?)').run(owner, 'pickle', hex(32), pcKey, now());
  await g.api('runnerset', { role: 'pickle', runner: 'pc' });
  assert.equal((await g.api('autorun', {})).roles.pickle.note, 'PC 연결 도구의 조회 기록이 아직 없습니다. PC 연결 도구가 켜져 있는지 확인하세요.');
  // PC가 맡으면 PC의 간격. 따로 정하지 않았으면 5분(닷츠 1시간)
  for (const role of ['pickle', 'muse', 'dots']) await f.api('runnerset', { role, runner: 'pc' });
  for (const [role, every] of [['pickle', 300], ['muse', 300], ['dots', 3600]]) {
    polled(role, every + 30, pcKey);
    [, late, note] = await seen(role);
    assert.deepEqual([role, (await seen(role))[0], late], [role, every, false]);
    assert.match(note, /PC 연결 도구가 (5분|1시간)마다 조회합니다/);
    polled(role, every + 90, pcKey);
    [, late, note] = await seen(role);
    assert.equal(late, true, role);
    assert.match(note, /PC 연결 도구가 켜져 있는지 확인하세요/);
  }
  await f.api('runnerset', { role: 'pickle', pc_interval: 1800 });
  assert.deepEqual((await seen('pickle')).slice(0, 2), [1800, false]);
  // 맡은 PC의 키가 없으면 다시 앱 기준
  f.sql.prepare("DELETE FROM ieum_rest_poll WHERE role='pickle'").run();
  f.sql.prepare("INSERT INTO ieum_rest_native(owner,role,last_poll) VALUES(?,'pickle',?)").run(owner, now() - 7200);
  assert.deepEqual((await seen('pickle')).slice(0, 2), [86400, false]);
});

test('닷츠 클라우드 · 켜기·끄기는 기존 클라우드 설정과 같고, 지금 실행은 기록에 남는다', async (t) => {
  const f = setup(t);
  const calls = [];
  f.env.AI = { async run(model) { calls.push(model); return { response: '처리할 것 없음' }; } };
  let dots = (await f.api('autorun', {})).roles.dots;
  assert.deepEqual([dots.available, dots.enabled], [true, false]);
  dots = (await f.api('autorunset', { role: 'dots', enabled: true })).roles.dots;
  assert.deepEqual([dots.mode, dots.enabled], ['cloud', true]);
  assert.equal((await f.api('dotscloud', { action: 'status' })).enabled, true, '기존 닷츠 클라우드 설정과 같은 값');
  assert.ok(dots.next_run > now() && dots.next_run <= now() + 300);

  // 대기 건이 없으면 AI를 부르지 않고 '처리할 요청 없음'만 기록
  const out = await f.api('autorunnow', { role: 'dots' });
  assert.deepEqual(out.run, { outcome: 'skipped', detail: '처리할 닷츠 요청이 없습니다.' });
  assert.equal(calls.length, 0);
  assert.equal(out.roles.dots.log.length, 1);
  assert.equal(out.roles.dots.log[0].outcome, 'skipped');
  // cron의 빈 점검은 기록하지 않는다(5분마다 쌓이지 않게)
  await f.tick();
  assert.equal(f.count('ieum_autorun_log'), 1);
  // 기록은 역할당 최근 20건
  for (let i = 0; i < 25; i++) await f.api('autorunnow', { role: 'dots' });
  assert.equal(f.count('ieum_autorun_log', "role='dots'"), 20);

  dots = (await f.api('autorunset', { role: 'dots', enabled: false })).roles.dots;
  assert.equal(dots.enabled, false);
  assert.equal(f.sql.prepare('SELECT enabled FROM ieum_dots_cloud').get().enabled, 0);
  assert.notEqual(dots.mode, 'cloud');
});

test('듀엣 루틴 · cron은 듀엣 차례가 있을 때만 부르고, 같은 건은 다시 부르지 않으며, 끄면 부르지 않는다', async (t) => {
  const f = setup(t);
  f.env.IEUM_EVENTS_KEY = hex(32);
  const fired = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/trig_/);
    fired.push(init.body);
    return Response.json({ type: 'routine_fire', claude_code_session_id: 'session_synthetic' });
  };
  t.after(() => { globalThis.fetch = original; });
  // 듀엣 MCP 키 → 루틴 등록(Fire URL·토큰)
  const key = await f.call('key', { role: 'duet' });
  assert.equal(key.status, 200);
  await f.api('autonomy', {
    action: 'claude', op: 'connect', confirm: true,
    url: 'https://api.anthropic.com/v1/claude_code/routines/trig_' + hex(12) + '/fire',
    token: ['sk', 'ant', 'oat01', hex(24)].join('-'),
  });
  let duet = (await f.api('autorun', {})).roles.duet;
  assert.deepEqual([duet.mode, duet.available, duet.enabled], ['routine', true, true]);
  assert.match(duet.note, /최소 15분 간격/);

  // 듀엣 차례가 없으면 부르지 않는다
  await f.tick();
  assert.equal(fired.length, 0);
  assert.equal(f.count('ieum_autorun_log'), 0);
  const job = (id) =>
    f.sql.prepare(`INSERT INTO ieum_job(id,owner,title,source,request_id,created_at,roles,automatic)
      VALUES(?,?,'가상 업무','가상 자료',?,?,'["duet"]',1)`).run(id, owner, hex(8), now() + 1);
  // 루틴 등록과 같은 초에 생긴 요청은 이미 있던 것으로 볼 수 있어 1초 뒤 요청으로 만든다
  job(1);
  await new Promise((r) => setTimeout(r, 1100));
  await f.tick();
  assert.equal(fired.length, 1, '듀엣 차례가 생기면 한 번');
  assert.equal(fired[0], '{}', '업무 내용·키를 보내지 않음');
  duet = (await f.api('autorun', {})).roles.duet;
  assert.equal(duet.log[0].outcome, 'ok');
  assert.ok(duet.last_run >= now() - 5);
  assert.ok(duet.next_run >= duet.last_run + 900, '최소 15분 간격');
  // 15분 안에는 다시 부르지 않는다
  await f.tick();
  assert.equal(fired.length, 1);
  // 15분이 지나도 이미 부른 같은 건으로는 다시 부르지 않는다
  f.sql.prepare("UPDATE ieum_claude_delivery SET updated=updated-1000 WHERE status='meter'").run();
  await f.tick();
  assert.equal(fired.length, 1);
  // 지금 실행: 부를 건이 없으면 기록만
  const idle = await f.api('autorunnow', { role: 'duet' });
  assert.equal(idle.run.outcome, 'skipped');
  assert.equal(fired.length, 1);

  // 끄면 새 차례가 있어도 cron은 부르지 않는다
  duet = (await f.api('autorunset', { role: 'duet', enabled: false })).roles.duet;
  assert.equal(duet.enabled, false);
  // 끄는 것은 5분 점검뿐: 안내가 실제 동작(새 요청 때 즉시 호출은 계속)과 같아야 한다
  assert.match(duet.note, /5분 점검이 꺼져/);
  assert.match(duet.note, /즉시 호출은 계속/);
  job(2);
  await new Promise((r) => setTimeout(r, 1100));
  f.sql.prepare("UPDATE ieum_claude_delivery SET updated=updated-1000 WHERE status='meter'").run();
  await f.tick();
  assert.equal(fired.length, 1);
  // 꺼져 있어도 지금 실행은 된다(새 건 한 번)
  const now2 = await f.api('autorunnow', { role: 'duet' });
  assert.equal(now2.run.outcome, 'ok');
  assert.equal(fired.length, 2);
  // 호출 한도(30초 간격)에 걸리면 '차례 없음'이 아니라 한도 안내
  job(3);
  await new Promise((r) => setTimeout(r, 1100));
  const capped = await f.api('autorunnow', { role: 'duet' });
  assert.equal(capped.run.outcome, 'skipped');
  assert.match(capped.run.detail, /조금 전에 불렀습니다\. 30초 뒤/);
  assert.doesNotMatch(capped.run.detail, /차례가 없습니다/);
  assert.equal(fired.length, 2);
  // 실패 기록은 한국어(내부 코드 network·http_500 노출 없음)
  f.sql.prepare("UPDATE ieum_claude_delivery SET updated=updated-4000 WHERE status='meter'").run();
  globalThis.fetch = async (url, init) => {
    fired.push(init.body);
    return new Response('down', { status: 503 });
  };
  const failed = await f.api('autorunnow', { role: 'duet' });
  assert.equal(failed.run.outcome, 'error');
  assert.match(failed.run.detail, /Claude 서버 오류\(503\)/);
  assert.doesNotMatch(failed.run.detail, /http_|network/);
  assert.equal(fired.length, 3);
  // 자율 협업이 꺼져 있으면 지금 실행도 409
  f.sql.prepare("INSERT INTO ieum_policy(owner,settings,changed,revision) VALUES(?,?,?,?)")
    .run(owner, JSON.stringify({ enabled: false, compile: true, documents: true, escalate: true, auto_finalize: false, delay: 30 }), now(), hex(8));
  await f.refused('autorunnow', { role: 'duet' }, /자율 협업이 꺼져/);
});

test('닷츠 클라우드 · 무료 사용량을 다 쓰면 한국어로 알리고, 다음 충전(한국 시간 오전 9시)까지 5분 반복을 쉰다', async (t) => {
  const f = setup(t);
  f.env.AI = { async run() { throw new Error('4006: you have used up your daily free allocation of 10,000 neurons'); } };
  const at = now() - 60;
  f.sql.prepare('INSERT INTO ieum_dots_cloud(owner,enabled,model,updated,last_check,last_run,last_result,last_ok,runs) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(owner, 1, '@cf/openai/gpt-oss-120b', at, at, at, '실패 · 4006: you have used up your daily free allocation of 10,000 neurons, please upgrade', 0, 3);
  f.sql.prepare("INSERT INTO ieum_autorun_log(owner,role,at,outcome,detail) VALUES(?,'dots',?,'error',?)")
    .run(owner, at, '실패 · 4006: you have used up your daily free allocation of 10,000 neurons');
  const status = await f.api('dotscloud', { action: 'status' });
  assert.match(status.last_result, /오늘 무료 사용량\(하루 1만 뉴런\)을 다 썼습니다/);
  assert.doesNotMatch(status.last_result, /neurons|allocation/);
  assert.equal(status.paused_until, (Math.floor(at / 86400) + 1) * 86400);
  const dots = (await f.api('autorun', {})).roles.dots;
  assert.match(dots.log[0].detail, /오늘 무료 사용량/);
  // 쉬는 동안 cron은 이 소유자를 건너뛴다(last_check가 그대로).
  await f.tick();
  assert.equal(f.sql.prepare('SELECT last_check FROM ieum_dots_cloud').get().last_check, at);
  // 충전 시각이 지나면 다시 확인한다.
  f.sql.prepare('UPDATE ieum_dots_cloud SET last_run=?, last_check=?').run(at - 86400 * 2, at - 86400 * 2);
  await f.tick();
  assert.ok(f.sql.prepare('SELECT last_check FROM ieum_dots_cloud').get().last_check > at - 86400);
});

// ---- 서버가 못 부르는 비서와 꺼 둔 닷츠 ----
test('자동 실행 · 제미나이·그록은 켜기와 지금 실행 모두 409이고 닷츠 설정은 그대로다', async (t) => {
  const f = setup(t);
  const calls = [];
  f.env.AI = { async run(model) { calls.push(model); return { response: '처리할 것 없음' }; } };
  const cloud = () => f.sql.prepare('SELECT enabled,model FROM ieum_dots_cloud').all().map((r) => ({ ...r }));
  for (const start of [null, true, false]) {
    if (start !== null) await f.api('autorunset', { role: 'dots', enabled: start });
    const before = cloud(), logs = f.count('ieum_autorun_log');
    for (const [role, who] of [['gemini', '제미나이는'], ['grok', '그록은']]) {
      for (const [path, data] of [['autorunset', { role, enabled: true }], ['autorunset', { role, enabled: false }], ['autorunnow', { role }]])
        assert.equal(await f.refused(path, data), who + ' 서버에서 부를 수 없습니다. 앱이나 PC가 맡게 하세요.');
    }
    assert.deepEqual(cloud(), before, '닷츠 클라우드 설정이 바뀌지 않는다');
    assert.equal(f.count('ieum_autorun_log'), logs);
  }
  assert.equal(calls.length, 0);
});

test('자동 실행 · 닷츠를 꺼 두었으면 지금 실행을 하지 않고 까닭을 말한다', async (t) => {
  const f = setup(t);
  const calls = [];
  f.env.AI = { async run(model) { calls.push(model); return { response: '처리할 것 없음' }; } };
  await f.refused('autorunnow', { role: 'dots' }, /닷츠 클라우드 실행이 꺼져 있어 부르지 않았습니다/);
  await f.api('autorunset', { role: 'dots', enabled: true });
  assert.equal((await f.api('autorunnow', { role: 'dots' })).run.outcome, 'skipped');
  const logs = f.count('ieum_autorun_log');
  // 앱이나 PC에 맡겨 두었으면 서버가 겹쳐 부르지 않는다
  await f.api('runnerset', { role: 'dots', runner: 'app' });
  await f.refused('autorunnow', { role: 'dots' }, /앱 예약이 닷츠를 맡고 있어 부르지 않았습니다/);
  await f.api('runnerset', { role: 'dots', runner: 'server' });
  await f.api('autorunset', { role: 'dots', enabled: true });
  // 비서 자체를 꺼 두었을 때
  await f.api('roleswitch', { action: 'set', role: 'dots', enabled: false });
  await f.refused('autorunnow', { role: 'dots' }, /닷츠가 꺼져 있어 부르지 않았습니다/);
  assert.equal(f.count('ieum_autorun_log'), logs, '부르지 않은 일은 기록하지 않는다');
  assert.equal(calls.length, 0);
});

test('자동 실행 · 피클·뮤즈의 409 글은 그대로다', async (t) => {
  const f = setup(t);
  for (const [role, name] of [['pickle', '피클'], ['muse', '뮤즈']])
    for (const [path, data] of [['autorunset', { role, enabled: true }], ['autorunnow', { role }]])
      assert.equal(await f.refused(path, data),
        `${name}는 앱이 직접 조회합니다. 서버가 앱을 깨우거나 켜고 끌 수 없습니다. 예: ${name} 앱에서 "이음 확인" 실행`);
});

test('자동 실행 · 정한 횟수(1시간 12번)를 넘으면 서버가 부르기를 거절한다', async (t) => {
  const f = setup(t);
  f.env.IEUM_EVENTS_KEY = hex(32);
  const fired = [], original = globalThis.fetch;
  globalThis.fetch = async () => { fired.push(1); return Response.json({ type: 'routine_fire', claude_code_session_id: 'session_synthetic' }); };
  t.after(() => { globalThis.fetch = original; });
  await f.api('key', { role: 'duet' });
  await f.api('autonomy', { action: 'claude', op: 'connect', confirm: true,
    url: 'https://api.anthropic.com/v1/claude_code/routines/trig_' + hex(12) + '/fire', token: ['sk', 'ant', 'oat01', hex(24)].join('-') });
  f.sql.prepare(`INSERT INTO ieum_job(id,owner,title,source,request_id,created_at,roles,automatic) VALUES(1,?,'가상 업무','가상 자료',?,?,'["duet"]',1)`)
    .run(owner, hex(8), now() + 1);
  await new Promise((r) => setTimeout(r, 1100));
  const add = f.sql.prepare("INSERT INTO ieum_claude_delivery(owner,event_id,binding,batch,attempts,status,updated) VALUES(?,?,'b',?,1,'meter',?)");
  for (let i = 0; i < 12; i++) add.run(owner, 'meter:' + i, hex(20), now() - 600 - i);
  const out = await f.api('autorunnow', { role: 'duet' });
  assert.equal(out.run.outcome, 'skipped');
  assert.match(out.run.detail, /한 시간에 12번까지/);
  assert.equal(fired.length, 0);
  // 하나가 1시간을 넘기면 다시 부른다
  f.sql.prepare("UPDATE ieum_claude_delivery SET updated=updated-3600 WHERE event_id='meter:11'").run();
  assert.equal((await f.api('autorunnow', { role: 'duet' })).run.outcome, 'ok');
  assert.equal(fired.length, 1);
});

// 거절된 열쇠(401)로 밀린 차례 하나가 있는 듀엣
async function refusedDuet(t) {
  const f = setup(t), fired = [], original = globalThis.fetch;
  f.env.IEUM_EVENTS_KEY = hex(32);
  f.reply = 401;
  globalThis.fetch = async (url, req) => {
    fired.push({ url: String(url), auth: req.headers.Authorization });
    return f.reply === 200 ? Response.json({ type: 'routine_fire', claude_code_session_id: 'session_synthetic' }) : new Response(null, { status: f.reply });
  };
  t.after(() => { globalThis.fetch = original; });
  const url = 'https://api.anthropic.com/v1/claude_code/routines/trig_' + hex(12) + '/fire';
  const key = () => ['sk', 'ant', 'oat01', hex(24)].join('-');
  const save = (more = {}) => f.api('autonomy', { action: 'claude', op: 'connect', confirm: true, token: key(), ...more });
  await f.api('key', { role: 'duet' });
  await save({ url });
  f.sql.prepare(`INSERT INTO ieum_job(id,owner,title,source,request_id,created_at,roles,automatic) VALUES(1,?,'가상 업무','가상 자료',?,?,'["duet"]',1)`)
    .run(owner, hex(8), now() + 1);
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal((await f.api('autorunnow', { role: 'duet' })).run.outcome, 'error');
  assert.equal(fired.length, 1);
  // 30초 간격을 지난 것으로 둔다
  const later = () => f.sql.prepare("UPDATE ieum_claude_delivery SET updated=updated-60 WHERE status='meter'").run();
  later();
  return { ...f, f, fired, url, key, save, later };
}

test('듀엣 새 열쇠 · 열쇠만 넣어도 저장된 주소로 이어지고, 밀린 일로 한 번 다시 불러 그 결과를 돌려준다', async (t) => {
  const x = await refusedDuet(t), token = x.key();
  // 새 열쇠도 거절되면 저장은 되고 까닭을 돌려준다
  let out = await x.save({ token });
  assert.equal(out.ok && out.connected, true);
  assert.equal(x.fired.length, 2);
  assert.deepEqual(x.fired[1], { url: x.url, auth: 'Bearer ' + token });
  assert.equal(out.run.outcome, 'error');
  assert.equal(out.last_outcome, 'http_401');
  // 맞는 열쇠면 Claude가 접수한다
  x.later();
  x.f.reply = 200;
  const good = x.key();
  out = await x.save({ token: good });
  assert.equal(x.fired.length, 3);
  assert.equal(x.fired[2].url, x.url);
  assert.deepEqual([out.run.outcome, out.last_outcome, out.pending], ['ok', 'accepted', 0]);
  // 열쇠와 주소는 어디에도 되돌려주지 않는다
  const told = JSON.stringify([out, await x.api('autonomy', { action: 'claude', op: 'status' }), await x.api('autorun', {})]);
  for (const s of [good, token, x.url]) assert.ok(!told.includes(s));
  // 이미 부른 일만 남았으면 다시 부르지 않고 까닭을 말한다(사용량)
  x.later();
  out = await x.save();
  assert.equal(out.run.outcome, 'skipped');
  assert.match(out.run.detail, /이미 부른 건은 다시 부르지 않습니다/);
  assert.equal(x.fired.length, 3);
  // 남은 일이 하나도 없으면 저장만 한다
  x.sql.prepare("UPDATE ieum_job SET duet='끝' WHERE id=1").run();
  out = await x.save();
  assert.equal(out.run, undefined);
  assert.equal(x.fired.length, 3);
});

test('듀엣 새 열쇠 · 밀린 일이 있어도 열쇠를 저장할 수 있고, 부르지 못한 때는 까닭을 말한다', async (t) => {
  const x = await refusedDuet(t);
  // 방금 불러서 30초가 안 지났다
  x.sql.prepare("UPDATE ieum_claude_delivery SET updated=? WHERE status='meter'").run(now() - 5);
  let out = await x.save();
  assert.deepEqual([out.connected, out.pending, out.run.outcome], [true, 1, 'skipped']);
  assert.match(out.run.detail, /30초 뒤 다시/);
  x.later();
  await x.api('autonomy', { action: 'policy', confirm: true, policy: { enabled: false, compile: true, documents: true, escalate: true, auto_finalize: false, delay: 30, job_maker: 'agent', debate_maker: 'pickle' } });
  out = await x.save();
  assert.deepEqual([out.pending, out.run.outcome], [1, 'skipped']);
  assert.match(out.run.detail, /자율 협업이 꺼져/);
  await x.api('roompause', { action: 'pause', until: 'manual' });
  out = await x.save();
  assert.match(out.run.detail, /일시정지/);
  assert.equal(x.fired.length, 1);
});

test('듀엣 새 열쇠 · 저장된 등록이 없으면 주소도 함께 받고, 주소를 적었으면 그대로 검사한다', async (t) => {
  const f = setup(t);
  f.env.IEUM_EVENTS_KEY = hex(32);
  await f.api('key', { role: 'duet' });
  const token = ['sk', 'ant', 'oat01', hex(24)].join('-');
  await f.refused('autonomy', { action: 'claude', op: 'connect', confirm: true, token }, /주소도 함께/);
  for (const url of ['', null, 'https://example.invalid/fire'])
    assert.equal((await f.call('autonomy', { action: 'claude', op: 'connect', confirm: true, token, url })).status, 400);
  assert.equal(f.count('ieum_claude_wake'), 0);
});

// 잘 되던 듀엣의 열쇠를 미리 바꾸는 때. 아직 안 부른 일이 새 열쇠 때문에 조용히 버려지면 안 된다
async function workingDuet(t) {
  const x = await refusedDuet(t);
  x.f.reply = 200;
  await x.save();
  x.sql.prepare("UPDATE ieum_job SET duet='끝' WHERE id=1").run();
  await x.api('autorun', {});
  x.later();
  x.fired.length = 0;
  x.job = (id, at = now()) => x.sql.prepare(`INSERT INTO ieum_job(id,owner,title,source,request_id,created_at,roles,automatic) VALUES(?,?,'가상 업무','가상 자료',?,?,'["duet"]',1)`)
    .run(id, owner, hex(8), at);
  return x;
}

test('듀엣 새 열쇠 · 일시정지 중에 온 일은 열쇠를 바꿔도 남아 있다가 다시 시작하면 부른다', async (t) => {
  const x = await workingDuet(t);
  await x.api('roompause', { action: 'pause', until: 'manual' });
  x.job(2);
  await new Promise((r) => setTimeout(r, 1100));
  const out = await x.save();
  assert.match(out.run.detail, /일시정지/, '저장만 하고 까닭을 말한다');
  assert.equal(x.fired.length, 0);
  await x.api('roompause', { action: 'resume' });
  if (!x.fired.length) await x.api('autorunnow', { role: 'duet' });
  assert.equal(x.fired.length, 1);
});

test('듀엣 새 열쇠 · 30초 간격 때문에 기다리던 일도 새 열쇠로 부른다', async (t) => {
  const x = await workingDuet(t);
  x.sql.prepare("INSERT INTO ieum_claude_delivery(owner,event_id,binding,batch,attempts,status,updated) VALUES(?,'attempt:x','b','x',1,'meter',?)").run(owner, now() - 5);
  x.job(2);
  assert.match((await x.api('autorunnow', { role: 'duet' })).run.detail, /30초 뒤 다시/);
  await new Promise((r) => setTimeout(r, 1100));
  x.later();
  const token = x.key(), out = await x.save({ token });
  assert.equal(out.run?.outcome, 'ok');
  assert.deepEqual(x.fired.map((r) => r.auth), ['Bearer ' + token]);
  // 접수된 일은 열쇠를 또 바꿔도 두 번 부르지 않는다
  x.later();
  await x.save();
  assert.equal(x.fired.length, 1);
});

test('듀엣 새 열쇠 · 새 열쇠를 저장하면 옛 열쇠의 거절 기록이 최근 결과로 남지 않는다', async (t) => {
  const x = await refusedDuet(t), last = async () => (await x.api('autorun', {})).roles.duet.log[0];
  assert.match((await last()).detail, /401/);
  // 그사이 다른 길로 일이 끝나 부를 것이 없다
  x.sql.prepare("UPDATE ieum_job SET duet='끝' WHERE id=1").run();
  const out = await x.save();
  assert.equal(out.run, undefined);
  assert.equal(x.fired.length, 1);
  assert.equal((await last()).outcome, 'skipped');
  assert.match((await last()).detail, /새 열쇠를 저장했습니다/);
  // 일이 남았어도 일시정지라 부르지 못한 때
  const y = await refusedDuet(t);
  await y.api('roompause', { action: 'pause', until: 'manual' });
  assert.equal((await y.save()).run.outcome, 'skipped');
  assert.equal((await y.api('autorun', {})).roles.duet.log[0].outcome, 'skipped');
});

test('듀엣 시험 신호 · 서버가 부르지 않는 듀엣이면 시험 업무를 만들지 않고 까닭을 말한다', async (t) => {
  const x = await workingDuet(t), probe = { action: 'route_probe', role: 'duet', route: 'tracking', send: true };
  const jobs = () => x.count('ieum_job'), before = jobs();
  await x.api('runnerset', { role: 'duet', runner: 'app' });
  await x.refused('automation', probe, /앱 예약이 듀엣을 맡고 있어/);
  await x.api('roleswitch', { action: 'set', role: 'duet', enabled: false });
  await x.refused('automation', probe, /듀엣이 꺼져 있어/);
  await x.api('roleswitch', { action: 'set', role: 'duet', enabled: true });
  assert.equal(jobs(), before);
  assert.equal(x.fired.length, 0);
  await x.api('runnerset', { role: 'duet', runner: 'server' });
  assert.equal((await x.api('automation', probe)).test.status, 'accepted');
  assert.equal(x.fired.length, 1);
});
