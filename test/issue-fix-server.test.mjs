// ‘조치 필요’ 띠의 서버 쪽. 60일 동안 쓰지 않아 저절로 끊긴 피클은 관리자에게만 알리고, 띠의 단추가 보내는 요청은 서버가 그대로 받는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import worker from '../dist/server/index.js';

const site = 'https://ieum.example.invalid', day = 86400;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const now = () => Math.floor(Date.now() / 1000);
function setup(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const f of fs.readdirSync('drizzle').filter((n) => n.endsWith('.sql')).sort()) sql.exec(fs.readFileSync('drizzle/' + f, 'utf8'));
  const DB = {
    prepare(s) {
      const st = sql.prepare(s);
      return { bind: (...a) => ({ first: () => st.get(...a) ?? null, all: () => ({ results: st.all(...a) }), run: () => st.run(...a) }) };
    },
    batch: async (list) => list.map((st) => st.all()),
  };
  const token = randomBytes(40).toString('hex');
  sql.prepare('INSERT INTO ieum_owner(id,owner) VALUES(1,?)').run('pk:owner');
  sql.prepare('INSERT INTO ieum_owner_session(hash,created,expires,seen,stepup_at) VALUES(?,?,?,?,?)').run(sha(token), now(), now() + 90 * day, now(), now());
  const send = (path, data, headers) => worker.fetch(new Request(site + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data) }), { DB, IEUM_AUTH: 'passkey' });
  const api = async (path, data) => {
    const r = await send('/api/' + path, data, { Origin: site, Cookie: '__Host-ieum-owner=' + token }), body = await r.json();
    assert.equal(r.status, 200, JSON.stringify(body));
    return body;
  };
  // 전용 브라우저를 승인한 피클. seen: 마지막으로 들어온 때
  const browser = async (seen, extra = '') => {
    await api('start', { role: 'pickle' });
    sql.prepare(`UPDATE ieum_link SET session='s',browser_write=1,seen=?,grace=?,pair_ticket=NULL,pair_until=NULL${extra} WHERE role='pickle'`).run(seen, seen - 100);
  };
  const pickle = async () => (await api('connections', {})).agents.find((a) => a.role === 'pickle');
  return { sql, send, api, browser, pickle, DB };
}

test('60일 쉰 피클 · 저절로 끊긴 때에만 마지막으로 들어온 시각을 관리자에게 준다', async (t) => {
  const f = setup(t);
  assert.ok(!('idle_at' in await f.pickle()), '연결한 적이 없으면 말하지 않는다');
  await f.browser(now() - 59 * day);
  assert.ok(!('idle_at' in await f.pickle()), '아직 살아 있다');
  const last = now() - 61 * day;
  await f.browser(last);
  const gone = await f.pickle();
  assert.deepEqual([gone.connected, gone.idle_at], [false, last]);
  assert.ok((await f.api('connections', {})).agents.filter((a) => a.role !== 'pickle').every((a) => !('idle_at' in a)));
  // 그 뒤 다시 들어왔으면 지난 일이다
  await f.browser(now() - 10);
  assert.ok(!('idle_at' in await f.pickle()));
});

test('60일 쉰 피클 · 조회 키로 쓰던 피클도 같고, 다른 길이 살아 있으면 말하지 않는다', async (t) => {
  const f = setup(t);
  await f.api('rest', { role: 'pickle', action: 'issue', revision: null });
  await f.browser(now() - 61 * day);
  assert.ok(!('idle_at' in await f.pickle()), '새 키가 살아 있다');
  const last = now() - 70 * day;
  f.sql.prepare("UPDATE ieum_role_key SET issued_at=?,last_poll=?,last_test=NULL,grace=NULL WHERE role='pickle'").run(last - 5 * day, last);
  f.sql.prepare("UPDATE ieum_link SET session=NULL WHERE role='pickle'").run();
  assert.equal((await f.pickle()).idle_at, last);
});

test('60일 쉰 피클 · 스스로 끊었거나 잠근 피클은 알리지 않는다', async (t) => {
  const f = setup(t);
  await f.browser(now() - 61 * day, ',session=NULL');
  assert.ok(!('idle_at' in await f.pickle()));
  f.sql.prepare("DELETE FROM ieum_link WHERE role='pickle'").run();
  assert.ok(!('idle_at' in await f.pickle()));
});

test('60일 쉰 피클 · 비서가 받는 답에는 연결 상태가 없다', async (t) => {
  const f = setup(t);
  await f.browser(now() - 61 * day);
  const { key } = await f.api('key', { role: 'muse' });
  const call = async (name, args = {}) => {
    const r = await f.send('/bridge', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { Authorization: 'Bearer ' + key });
    assert.equal(r.status, 200);
    return r.text();
  };
  for (const [name, args] of [['ieum_status'], ['ieum_list', { details: true }], ['ieum_checkin', {}]]) assert.doesNotMatch(await call(name, args), /idle_at|browser_expires|mcp_expires/, name);
});

test('띠의 단추 · 화면이 보내는 요청을 서버가 그대로 받고, 정해 둔 설정은 바뀌지 않는다', async (t) => {
  const f = setup(t);
  // 자율 협업 켜기: 읽은 정책에서 켜기만 바꿔 그대로 보낸다
  const policy = { ...(await f.api('autonomy', { action: 'overview' })).policy, enabled: false, escalate: true, documents: false };
  await f.api('autonomy', { action: 'policy', policy, confirm: true });
  const read = (await f.api('autonomy', { action: 'overview' })).policy;
  await f.api('autonomy', { action: 'policy', policy: { ...read, enabled: true }, confirm: true });
  assert.deepEqual((await f.api('autonomy', { action: 'overview' })).policy, { ...policy, enabled: true });
  assert.equal((await f.api('automation', { action: 'overview' })).preferred.duet.enabled, true);
  // 이 알림 끄기: 간격은 남고 알림만 꺼진다
  await f.api('monitor', { role: 'gemini', interval_minutes: 1440, external_confirmed: true });
  await f.api('monitor', { role: 'gemini', interval_minutes: 1440, external_confirmed: false });
  const { monitor } = (await f.api('automation', { action: 'overview' })).agents.find((a) => a.role === 'gemini');
  assert.deepEqual([monitor.interval_minutes, !!monitor.external_confirmed], [1440, false]);
  // 앱이 맡게 하기
  await f.api('runnerset', { role: 'muse', runner: 'app' });
  const run = await f.api('autorun', {});
  assert.equal(run.runners.muse.runner, 'app');
  assert.equal(run.runners.grok.runner, null);
  // 다시 점검: 답의 시각이 띠가 읽는 마지막 점검 기록과 같다
  const cycle = await f.api('autonomy', { action: 'run' });
  assert.deepEqual([cycle.ok, cycle.failed], [true, 0]);
  assert.deepEqual((await f.api('automation', { action: 'overview' })).cycle, { at: cycle.at, failed: 0 });
});

test('이 PC는 안 써요 · 꺼진 PC는 끊기만 해서는 목록에 남고, 지운 뒤에도 그 PC의 키는 10분 뒤 멈춘다', async (t) => {
  const f = setup(t), device = 'a'.repeat(32), old = now() - 5 * day;
  await f.api('rest', { role: 'grok', action: 'issue', revision: null });
  const { revision } = f.sql.prepare("SELECT revision FROM ieum_role_key WHERE role='grok' AND kind='rest'").get();
  f.sql.prepare('INSERT INTO ieum_connect_device(owner,device,host,version,roles,first_seen,last_seen,keys) VALUES(?,?,?,?,?,?,?,?)')
    .run('pk:owner', device, '옛 노트북', '0.12.0', '["grok"]', old, old, JSON.stringify({ grok: revision }));
  await f.api('devicecommand', { device, type: 'disconnect' });
  assert.equal((await f.api('devices', {})).devices.length, 1, '끊어도 목록에 남아 띠의 줄이 되돌아온다');
  await f.api('devicedelete', { device });
  assert.equal((await f.api('devices', {})).devices.length, 0);
  const live = () => f.sql.prepare("SELECT count(*) AS n FROM ieum_role_key WHERE role='grok' AND kind='rest' AND retired_at IS NULL").get().n;
  assert.equal(live(), 1);
  f.sql.prepare('UPDATE ieum_connect_command SET created=created-700').run();
  await worker.scheduled({ cron: '*/5 * * * *' }, { DB: f.DB, IEUM_AUTH: 'passkey' }, { waitUntil() {} });
  assert.equal(live(), 0, '목록에서 지워도 끊기는 그대로 이루어진다');
});

test('이 PC는 안 써요 · 누구의 것인지 모르는 키는 지운 뒤에도 살아 있고, 그 PC가 돌아오면 목록에 다시 나타난다', async (t) => {
  const f = setup(t), old = now() - 5 * day;
  const { token } = await f.api('rest', { role: 'grok', action: 'issue', revision: null });
  assert.match(token, /^irp_/);
  // 두 PC가 같은 비서를 맡았고 그 키로 보고한 적이 없으면 서버는 어느 PC의 키인지 정하지 않는다
  for (const [id, host] of [['a', '옛 노트북'], ['b', '사무실 PC']])
    f.sql.prepare('INSERT INTO ieum_connect_device(owner,device,host,version,roles,first_seen,last_seen,keys) VALUES(?,?,?,?,?,?,?,?)')
      .run('pk:owner', id.repeat(32), host, '0.12.0', '["grok"]', old, old, '{}');
  const device = 'a'.repeat(32);
  await f.api('devicecommand', { device, type: 'disconnect' });
  await f.api('devicedelete', { device });
  f.sql.prepare('UPDATE ieum_connect_command SET created=created-700').run();
  await worker.scheduled({ cron: '*/5 * * * *' }, { DB: f.DB, IEUM_AUTH: 'passkey' }, { waitUntil() {} });
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM ieum_role_key WHERE role='grok' AND kind='rest' AND retired_at IS NULL").get().n, 1, '키는 멈추지 않았다');
  const back = await f.send('/api/v1/device/report', { device, host: '옛 노트북', version: '0.12.0', roles: ['grok'], cli: {}, paused: false, runs: [], acked: [] }, { Authorization: 'Bearer ' + token });
  assert.equal(back.status, 200, await back.clone().text());
  assert.deepEqual((await back.json()).commands, [], '10분이 지난 끊기 명령은 다시 보내지 않는다');
  assert.ok((await f.api('devices', {})).devices.some((d) => d.device === device), '목록에 다시 나타나 사용자가 볼 수 있다');
});
