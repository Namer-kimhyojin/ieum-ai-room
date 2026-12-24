// PC 연결 도구 원격 관리: 보고 인증·명령 전달·연결 해제 뒤 키 폐기·기기 상한·입력 제한·모두 끊기 정리,
// 그리고 비서 브라우저 연결의 확인 번호 대조(서버가 번호를 화면에 보내지 않는다).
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
        return out;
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
  const cookie = '__Host-ieum-owner=' + token;
  const send = (p, { method, data, raw, headers = {}, signedIn = false } = {}) => {
    const h = { ...headers };
    if (signedIn) h.Cookie = cookie;
    let body;
    if (raw !== undefined) {
      h['Content-Type'] = 'application/json';
      body = raw;
    } else if (data !== undefined) {
      h['Content-Type'] = 'application/json';
      body = JSON.stringify(data);
    }
    return worker.fetch(new Request(site + p, { method: method || (body ? 'POST' : 'GET'), headers: h, body }), env);
  };
  const call = (p, data) => send('/api/' + p, { data, headers: { Origin: site }, signedIn: true });
  const api = async (p, data) => {
    const r = await call(p, data);
    const body = await r.json();
    assert.equal(r.status, 200, p + ' ' + JSON.stringify(body));
    return body;
  };
  const report = (key, body, extra = {}) =>
    send('/api/v1/device/report', { data: body, headers: key ? { Authorization: 'Bearer ' + key, ...extra } : extra });
  const reportOk = async (key, body) => {
    const r = await report(key, body);
    const out = await r.json();
    assert.equal(r.status, 200, JSON.stringify(out));
    return out;
  };
  const issue = async (role) => (await api('rest', { role, action: 'issue', revision: null })).token;
  const count = (table, where = '1') => sql.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).get().n;
  const stepUp = (at) => sql.prepare('UPDATE ieum_owner_session SET stepup_at=?').run(at);
  const tick = () => worker.scheduled({ cron: '*/5 * * * *' }, env, null);
  return { sql, env, send, call, api, report, reportOk, issue, count, stepUp, tick };
}
const pc = (device, extra = {}) => ({
  device, host: 'OFFICE-PC', version: '0.4.2', roles: ['dots', 'duet'], cli: { dots: 'codex', duet: 'claude' },
  paused: false, runs: [], acked: [], ...extra,
});

test('보고 인증 · 키 없음·형식 오류·만료 키는 401, GET은 405, 다른 소유자 키는 그 소유자 범위만', async (t) => {
  const f = setup(t);
  const device = hex(16);
  assert.equal((await f.report(null, pc(device))).status, 401);
  assert.equal((await f.report('irp_' + 'z'.repeat(40), pc(device))).status, 401);
  assert.equal((await f.report('ieum_' + hex(20), pc(device))).status, 401);
  assert.equal((await f.send('/api/v1/device/report')).status, 405);
  // 만료 키: 60일 넘게 쓰지 않음
  const old = 'irp_' + hex(20);
  f.sql.prepare('INSERT INTO ieum_rest_poll(owner,role,digest,revision,issued_at) VALUES(?,?,?,?,?)')
    .run(owner, 'muse', sha(old), hex(20), now() - 61 * 86400);
  assert.equal((await f.report(old, pc(device))).status, 401);
  assert.equal(f.count('ieum_connect_device'), 0);

  // 내 기기에 명령을 걸어 둔다
  const key = await f.issue('dots');
  await f.reportOk(key, pc(device));
  const { id } = await f.api('devicecommand', { device, type: 'pause' });
  // 다른 소유자의 (유효한) 키로 같은 기기 ID를 보고해도 내 명령은 받지 못하고 내 기기 기록도 바뀌지 않는다
  const foreign = 'irp_' + hex(20);
  f.sql.prepare('INSERT INTO ieum_rest_poll(owner,role,digest,revision,issued_at) VALUES(?,?,?,?,?)')
    .run('other', 'dots', sha(foreign), hex(20), now());
  const theirs = await f.reportOk(foreign, pc(device, { host: 'INTRUDER', acked: [id] }));
  assert.deepEqual(theirs.commands, []);
  const mine = (await f.api('devices', {})).devices;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].host, 'OFFICE-PC');
  assert.deepEqual(mine[0].pending.map((c) => c.id), [id], '다른 소유자 ack로 처리되지 않음');
  assert.equal(f.count('ieum_connect_device', "owner='other'"), 1);
  // 소유자 API는 다른 소유자 기기를 다루지 못한다(목록에 없는 기기)
  const otherDevice = hex(16);
  await f.reportOk(foreign, pc(otherDevice));
  assert.equal((await f.call('devicecommand', { device: otherDevice, type: 'pause' })).status, 409);
  assert.equal((await f.call('devicedelete', { device: otherDevice })).status, 409);
});

test('명령 전달 · ack 전에는 다시 보내고 ack 뒤에는 다시 보내지 않으며, 목록에 실행 기록과 대기 명령이 보인다', async (t) => {
  const f = setup(t);
  const key = await f.issue('dots');
  const device = hex(16);
  const first = await f.reportOk(key, pc(device, { runs: [{ role: 'dots', at: new Date().toISOString(), outcome: 'ok', seconds: 12 }] }));
  assert.deepEqual(first.commands, []);
  assert.deepEqual(first.runners.dots, { runner: null, interval: null });
  const log = f.sql.prepare("SELECT detail FROM ieum_security_log WHERE event='device_new'").all();
  assert.equal(log.length, 1);
  assert.match(log[0].detail, /OFFICE-PC/);

  const pause = await f.api('devicecommand', { device, type: 'pause', roles: ['dots'] });
  assert.match(pause.id, /^[a-f0-9]{40}$/);
  // 같은 명령이 대기 중이면 새로 쌓지 않는다
  assert.equal((await f.api('devicecommand', { device, type: 'pause', roles: ['dots'] })).id, pause.id);
  const check = await f.api('devicecommand', { device, type: 'check_now' });
  const listed = (await f.api('devices', {})).devices[0];
  assert.deepEqual(listed.roles, ['duet', 'dots']);
  assert.deepEqual(listed.cli, { dots: 'codex', duet: 'claude' });
  assert.equal(listed.runs.length, 1);
  assert.deepEqual(listed.pending.map((c) => c.type), ['pause', 'check_now']);

  const sent = await f.reportOk(key, pc(device));
  assert.deepEqual(sent.commands, [{ id: pause.id, type: 'pause', roles: ['dots'] }, { id: check.id, type: 'check_now' }]);
  // ack 없이 다시 보고하면 같은 명령을 다시 받는다
  assert.equal((await f.reportOk(key, pc(device))).commands.length, 2);
  // ack 하면 다시 보내지 않는다
  assert.deepEqual((await f.reportOk(key, pc(device, { acked: [pause.id, check.id], paused: true }))).commands, []);
  assert.deepEqual((await f.reportOk(key, pc(device))).commands, []);
  const after = (await f.api('devices', {})).devices[0];
  assert.deepEqual(after.pending, []);
  assert.equal(f.count('ieum_security_log', "event='device_new'"), 1, '아는 기기는 다시 기록하지 않음');
  // 비서는 여섯이다. 모두 적은 명령도 받는다
  const all = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
  const six = await f.api('devicecommand', { device, type: 'pause', roles: all });
  assert.deepEqual((await f.reportOk(key, pc(device))).commands, [{ id: six.id, type: 'pause', roles: all }]);
  // 형식 오류
  assert.equal((await f.call('devicecommand', { device, type: 'shutdown' })).status, 400);
  assert.equal((await f.call('devicecommand', { device, type: 'pause', roles: ['owner'] })).status, 400);
  assert.equal((await f.call('devicecommand', { device: 'nope', type: 'pause' })).status, 400);
  // 삭제: 기기·대기 명령·기록이 사라진다
  assert.deepEqual(await f.api('devicedelete', { device }), { ok: true });
  assert.deepEqual((await f.api('devices', {})).devices, []);
  assert.equal(f.count('ieum_connect_run'), 0);
});

test('연결 해제 · 본인 재확인 필요, PC가 ack 하면 그 역할 조회 키만 폐기, 10분 무응답이면 cron이 폐기', async (t) => {
  const f = setup(t);
  const dots = await f.issue('dots');
  const duet = await f.issue('duet');
  const device = hex(16);
  await f.reportOk(dots, pc(device));
  // 재확인이 오래됐으면 연결 해제는 막히고 일시 중지는 된다
  f.stepUp(now() - 3600);
  const stale = await f.call('devicecommand', { device, type: 'disconnect', roles: ['dots'] });
  assert.equal(stale.status, 403);
  assert.equal((await stale.json()).error, 'stepup_required');
  assert.equal((await f.call('devicecommand', { device, type: 'pause' })).status, 200);
  f.stepUp(now());
  // 이 PC에서 안 쓰는 역할만 고르면 거절
  assert.equal((await f.call('devicecommand', { device, type: 'disconnect', roles: ['muse'] })).status, 409);
  const { id } = await f.api('devicecommand', { device, type: 'disconnect', roles: ['dots'] });
  assert.equal((await f.reportOk(dots, pc(device))).commands.some((c) => c.id === id && c.type === 'disconnect'), true);
  // PC는 닷츠 키를 지우고, 남은 듀엣 키로 ack를 보낸다
  await f.reportOk(duet, pc(device, { roles: ['duet'], acked: [id] }));
  assert.equal((await f.report(dots, pc(device))).status, 401, '닷츠 키 폐기');
  assert.equal((await f.send('/api/v1/dots/check', { headers: { Authorization: 'Bearer ' + dots } })).status, 401);
  assert.equal((await f.send('/api/v1/duet/check', { headers: { Authorization: 'Bearer ' + duet } })).status, 200, '듀엣 키는 그대로');
  assert.equal(f.count('ieum_security_log', "event='device_revoke'"), 1);

  // 10분 안에 ack가 없으면 cron이 폐기한다
  const second = hex(16);
  const muse = await f.issue('muse');
  await f.reportOk(muse, pc(second, { roles: ['muse'] }));
  const late = await f.api('devicecommand', { device: second, type: 'disconnect' });
  await f.tick();
  assert.equal((await f.send('/api/v1/muse/check', { headers: { Authorization: 'Bearer ' + muse } })).status, 200, '10분 전에는 유지');
  f.sql.prepare('UPDATE ieum_connect_command SET created=created-601 WHERE id=?').run(late.id);
  await f.tick();
  assert.equal((await f.send('/api/v1/muse/check', { headers: { Authorization: 'Bearer ' + muse } })).status, 401, 'cron 폐기');

  // 명령 뒤에 새로 받은 키는 늦은 ack로도 지워지지 않는다
  const third = hex(16);
  const pickle = await f.issue('pickle');
  await f.reportOk(pickle, pc(third, { roles: ['pickle'] }));
  const cut = await f.api('devicecommand', { device: third, type: 'disconnect' });
  const { revision } = f.sql.prepare("SELECT revision FROM ieum_role_key WHERE kind='rest' AND retired_at IS NULL AND owner=? AND role='pickle'").get(owner);
  const fresh = (await f.api('rest', { role: 'pickle', action: 'issue', revision })).token;
  await f.reportOk(fresh, pc(third, { roles: ['pickle'], acked: [cut.id] }));
  assert.equal((await f.send('/api/v1/pickle/check', { headers: { Authorization: 'Bearer ' + fresh } })).status, 200);
});

test('PC 창에서 연결 끊기 · 보낸 조회 키만 폐기하고 PC 목록에서도 바로 빠진다', async (t) => {
  const f = setup(t);
  const dots = await f.issue('dots');
  const duet = await f.issue('duet');
  const device = hex(16);
  await f.reportOk(dots, pc(device, { status: { dots: { state: 'ok', text: '조회 중' }, duet: { state: 'rest', text: '쉼' } } }));
  const leave = (key, data, method) =>
    f.send('/api/v1/device/disconnect', { data, method, headers: key ? { Authorization: 'Bearer ' + key } : {} });
  const alive = async (role, key) => (await f.send(`/api/v1/${role}/check`, { headers: { Authorization: 'Bearer ' + key } })).status;
  assert.equal((await leave(null, { device, role: 'dots' })).status, 401);
  assert.equal((await leave(dots, undefined, 'GET')).status, 405);
  assert.equal((await leave(dots, { device, role: 'duet' })).status, 400, '다른 역할은 끊지 못함');
  assert.equal((await leave(dots, { device: 'nope', role: 'dots' })).status, 400);
  assert.equal(await alive('dots', dots), 200);

  assert.equal((await leave(dots, { device, role: 'dots' })).status, 200);
  assert.equal(await alive('dots', dots), 401, '닷츠 키 폐기');
  assert.equal(await alive('duet', duet), 200, '듀엣 키는 그대로');
  let row = (await f.api('devices', {})).devices[0];
  assert.deepEqual([row.roles, Object.keys(row.cli), Object.keys(row.status)], [['duet'], ['duet'], ['duet']]);
  assert.equal(f.count('ieum_security_log', "event='device_revoke'"), 1);
  assert.equal((await leave(dots, { device, role: 'dots' })).status, 401, '이미 끊긴 키');

  // 다른 소유자의 키로는 내 PC 기록을 바꾸지 못한다
  const foreign = 'irp_' + hex(20);
  f.sql.prepare('INSERT INTO ieum_rest_poll(owner,role,digest,revision,issued_at) VALUES(?,?,?,?,?)').run('other', 'duet', sha(foreign), hex(20), now());
  assert.equal((await leave(foreign, { device, role: 'duet' })).status, 200);
  assert.deepEqual((await f.api('devices', {})).devices[0].roles, ['duet']);
  assert.equal(await alive('duet', duet), 200);

  // 마지막 비서까지 끊으면 PC는 목록에 남고 맡은 비서만 없다
  assert.equal((await leave(duet, { device, role: 'duet' })).status, 200);
  row = (await f.api('devices', {})).devices[0];
  assert.deepEqual([row.roles, row.host], [[], 'OFFICE-PC']);
});

test('연결 해제 · 같은 역할을 다른 PC에 다시 연결했으면 그 PC의 새 키는 지우지 않는다', async (t) => {
  const f = setup(t);
  const dotsA = await f.issue('dots');
  const duetA = await f.issue('duet');
  const pcA = hex(16);
  // PC A는 닷츠 키로 보고(roles는 시작할 때 정해진 dots·duet 그대로)
  await f.reportOk(dotsA, pc(pcA));
  // PC B에 닷츠를 다시 연결 → 닷츠 키 교체, A의 닷츠 키는 거부됨
  const { revision } = f.sql.prepare("SELECT revision FROM ieum_role_key WHERE kind='rest' AND retired_at IS NULL AND owner=? AND role='dots'").get(owner);
  const dotsB = (await f.api('rest', { role: 'dots', action: 'issue', revision })).token;
  const pcB = hex(16);
  await f.reportOk(dotsB, pc(pcB, { roles: ['dots'] }));
  // A는 남은 듀엣 키로 보고를 이어 간다
  await f.reportOk(duetA, pc(pcA));
  // A 연결 해제(전체) → A가 ack
  const { id } = await f.api('devicecommand', { device: pcA, type: 'disconnect' });
  await f.reportOk(duetA, pc(pcA, { acked: [id] }));
  assert.equal((await f.send('/api/v1/dots/check', { headers: { Authorization: 'Bearer ' + dotsB } })).status, 200, 'B의 닷츠 키는 유지');
  assert.equal((await f.send('/api/v1/duet/check', { headers: { Authorization: 'Bearer ' + duetA } })).status, 401, 'A의 듀엣 키는 폐기');

  // A가 한 번도 보고에 쓰지 않은 역할: A가 처음 보고한 뒤 발급된 키는 지우지 않는다(B가 아직 보고 전이어도)
  const museA = await f.issue('muse');
  const pcC = hex(16);
  await f.reportOk(museA, pc(pcC, { roles: ['muse', 'pickle'] }));
  f.sql.prepare('UPDATE ieum_connect_device SET first_seen=first_seen-60 WHERE device=?').run(pcC);
  const pickleNew = await f.issue('pickle');
  const cut = await f.api('devicecommand', { device: pcC, type: 'disconnect', roles: ['pickle'] });
  await f.reportOk(museA, pc(pcC, { roles: ['muse', 'pickle'], acked: [cut.id] }));
  assert.equal((await f.send('/api/v1/pickle/check', { headers: { Authorization: 'Bearer ' + pickleNew } })).status, 200);
});

test('연결 해제 · 서버가 시한으로 이미 폐기한 명령은 다시 연결한 PC에 다시 보내지 않는다', async (t) => {
  const f = setup(t);
  const muse = await f.issue('muse');
  const device = hex(16);
  await f.reportOk(muse, pc(device, { roles: ['muse'] }));
  // PC가 꺼져 있는 동안 연결 해제 → 10분 뒤 cron이 폐기
  const off = await f.api('devicecommand', { device, type: 'disconnect' });
  f.sql.prepare('UPDATE ieum_connect_command SET created=created-601 WHERE id=?').run(off.id);
  await f.tick();
  assert.equal((await f.report(muse, pc(device, { roles: ['muse'] }))).status, 401);
  assert.equal(f.count('ieum_connect_command', 'revoked IS NOT NULL AND acked IS NULL'), 1);
  // 같은 PC(같은 기기 ID)를 다시 연결 → 새 키로 보고해도 옛 연결 해제는 오지 않는다
  const fresh = await f.issue('muse');
  assert.deepEqual((await f.reportOk(fresh, pc(device, { roles: ['muse'] }))).commands, []);
  assert.deepEqual((await f.api('devices', {})).devices[0].pending, []);
  assert.equal((await f.send('/api/v1/muse/check', { headers: { Authorization: 'Bearer ' + fresh } })).status, 200);
  // 새로 연결 해제를 걸면 옛 명령에 묶이지 않고 새 명령이 생긴다
  const again = await f.api('devicecommand', { device, type: 'disconnect' });
  assert.equal(again.queued, true);
  assert.notEqual(again.id, off.id);
});

test('기기 상한 20대 · 입력 길이·문자 제한 · 실행 기록 중복 없음', async (t) => {
  const f = setup(t);
  const key = await f.issue('dots');
  // 형식 오류는 400(PC는 다시 시도), 401/404를 쓰지 않는다
  assert.equal((await f.report(key, pc('ABC'))).status, 400);
  assert.equal((await f.report(key, pc(hex(16).toUpperCase()))).status, 400);
  assert.equal((await f.send('/api/v1/device/report', { raw: '{bad', headers: { Authorization: 'Bearer ' + key } })).status, 400);
  assert.equal((await f.report(key, pc(hex(16), { host: 'x'.repeat(40000) }))).status, 413);

  const device = hex(32);
  const at = new Date().toISOString();
  const runs = Array.from({ length: 25 }, (_, i) => ({ role: 'dots', at: new Date(Date.now() - i * 1000).toISOString(), outcome: 'ok', seconds: i }));
  runs[0] = { role: 'dots', at, outcome: 'exploded', seconds: 1 };
  runs[1] = { role: 'owner', at, outcome: 'ok', seconds: 1 };
  runs[2] = { role: 'dots', at: 'yesterday', outcome: 'ok', seconds: 1 };
  runs[3] = { role: 'dots', at: new Date(Date.now() - 40 * 86400e3).toISOString(), outcome: 'ok', seconds: 1 };
  await f.reportOk(key, pc(device, {
    host: '  \u0007EVIL\nPC‮' + 'h'.repeat(100),
    version: '1.0; rm -rf /',
    roles: ['dots', 'owner', 'dots'],
    cli: { dots: 'codex --yolo', duet: 'claude', owner: 'x' },
    runs,
  }));
  const row = f.sql.prepare('SELECT * FROM ieum_connect_device').get();
  assert.equal(row.host.length, 64);
  assert.ok(row.host.startsWith('EVILPC'));
  assert.doesNotMatch(row.host, /[\u0000-\u001f‮]/);
  assert.equal(row.version, null);
  assert.equal(row.roles, '["dots"]');
  assert.equal(row.cli, '{"duet":"claude"}');
  // 25건 중 앞 20건만 받고, 그중 형식이 틀린 4건은 버린다
  assert.equal(f.count('ieum_connect_run'), 16);
  // 응답을 못 받아 PC가 같은 기록을 다시 보내도 한 번만 저장
  await f.reportOk(key, pc(device, { runs: runs.slice(4, 20) }));
  assert.equal(f.count('ieum_connect_run'), 16);

  // 상한: 소유자당 20대. 이미 아는 기기는 계속 보고할 수 있다
  for (let i = 0; i < 19; i++)
    f.sql.prepare('INSERT INTO ieum_connect_device(owner,device,first_seen,last_seen) VALUES(?,?,?,?)').run(owner, hex(16), now(), now());
  const over = await f.report(key, pc(hex(16)));
  assert.equal(over.status, 409);
  assert.match((await over.json()).error, /20대/);
  await f.reportOk(key, pc(device));
  assert.equal(f.count('ieum_connect_device'), 20);
});

test('실행 기록 보관 · 기기당 최근 200건, 30일 지난 기록은 cron이 정리', async (t) => {
  const f = setup(t);
  const key = await f.issue('dots');
  const device = hex(16);
  const insert = f.sql.prepare('INSERT INTO ieum_connect_run(owner,device,role,at,outcome,seconds) VALUES(?,?,?,?,?,?)');
  const base = now() - 1000; // 넣는 중에 초가 바뀌어도 같은 시각이 겹치지 않게 한 번만 읽는다
  for (let i = 0; i < 210; i++) insert.run(owner, device, 'dots', base - i, 'ok', 1);
  await f.reportOk(key, pc(device, { runs: [{ role: 'dots', at: new Date().toISOString(), outcome: 'timeout', seconds: 900 }] }));
  assert.equal(f.count('ieum_connect_run'), 200);
  assert.equal(f.count('ieum_connect_run', "outcome='timeout'"), 1, '새 기록은 남는다');
  insert.run(owner, device, 'dots', now() - 31 * 86400, 'ok', 1);
  await f.tick();
  assert.equal(f.count('ieum_connect_run', 'at<' + (now() - 30 * 86400)), 0);
  const view = (await f.api('devices', {})).devices[0];
  assert.equal(view.runs.length, 10, '목록에는 최근 10건');
  assert.equal(view.runs[0].outcome, 'timeout');
});

test('모두 끊기 · 기기 목록과 대기 명령을 지우고 실행 기록은 남긴다', async (t) => {
  const f = setup(t);
  const key = await f.issue('dots');
  const device = hex(16);
  await f.reportOk(key, pc(device, { runs: [{ role: 'dots', at: new Date().toISOString(), outcome: 'ok', seconds: 3 }] }));
  await f.api('devicecommand', { device, type: 'pause' });
  const out = await f.api('lockdown', {});
  assert.equal(out.devices, 1);
  assert.equal(out.device_commands, 1);
  assert.ok(out.total >= 2, '조회 키 1 + 기기 1');
  assert.equal(f.count('ieum_connect_device'), 0);
  assert.equal(f.count('ieum_connect_command'), 0);
  assert.equal(f.count('ieum_connect_run'), 1);
  assert.equal((await f.report(key, pc(device))).status, 401);
});

test('비서 브라우저 확인 번호 · 협업실에는 번호 대신 waiting만, 서버가 입력값을 대조', async (t) => {
  const f = setup(t);
  const role = 'duet';
  const { ticket, until } = await f.api('start', { role });
  const pair = async () => (await f.api('connections', {})).agents.find((a) => a.role === role).pair;
  assert.deepEqual(await pair(), { ticket, until, waiting: false });
  const req = await f.send('/role-api/request', { data: { ticket }, headers: { Origin: site } });
  const { mark } = await req.json();
  assert.match(mark, /^[1-9][0-9]{5}$/);
  const shown = await pair();
  assert.deepEqual(shown, { ticket, until, waiting: true });
  assert.doesNotMatch(JSON.stringify(await f.api('connections', {})), new RegExp(mark));
  const wrong = String((Number(mark) % 900000) + 100001).slice(0, 6);
  for (const typed of [wrong, '12345', '', 'abcdef']) {
    const r = await f.call('approve', { role, ticket, mark: typed });
    assert.equal(r.status, 409);
    assert.equal((await r.json()).error, '확인 번호가 다릅니다. 비서 화면의 6자리 번호를 그대로 입력하세요. 예: 482913');
  }
  // 띄어 쓴 번호도 같은 번호로 본다
  assert.deepEqual(await f.api('approve', { role, ticket, mark: mark.slice(0, 3) + ' ' + mark.slice(3) }), { ok: true });
  // 이미 처리된 요청은 번호와 상관없이 기존 안내
  const again = await f.call('approve', { role, ticket, mark });
  assert.equal(again.status, 409);
  assert.notEqual((await again.json()).error, '확인 번호가 다릅니다. 비서 화면의 6자리 번호를 그대로 입력하세요. 예: 482913');
});

test('실행 실패 이유 · 정한 낱말만 받아 보여 주고, 이유가 없는 옛 PC 도구도 그대로 받는다', async (t) => {
  const f = setup(t);
  const key = await f.issue('gemini');
  const device = hex(16);
  const at = (i) => new Date(Date.now() - i * 1000).toISOString();
  await f.reportOk(key, pc(device, { roles: ['gemini'], runs: [
    { role: 'gemini', at: at(1), outcome: 'error', seconds: 3, reason: 'login' },
    { role: 'gemini', at: at(2), outcome: 'error', seconds: 3, reason: 'Error: token abc' },
    { role: 'gemini', at: at(3), outcome: 'ok', seconds: 9, reason: 'login' },
    { role: 'gemini', at: at(4), outcome: 'error', seconds: 3 },
  ] }));
  const { runs } = (await f.api('devices', {})).devices[0];
  assert.deepEqual(runs.map((r) => [r.outcome, r.reason]), [['error', 'login'], ['error', undefined], ['ok', undefined], ['error', undefined]]);
  assert.equal(f.count('ieum_connect_run', "outcome LIKE '%token%'"), 0);
});
