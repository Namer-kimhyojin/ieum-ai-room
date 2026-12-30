// 저장소 읽기 줄이기: Cloudflare D1 무료 요금은 하루에 읽을 수 있는 줄 수가 정해져 있다(500만 줄).
// 자주 도는 질문이 표를 통째로 훑지 않고 찾는 길(색인)로 가는지, 한도를 넘었을 때 까닭을 바로 말하는지 본다.
// 예) 알림 345줄 가운데 ‘한 번 보는 신호’ 30줄만 읽기, 업무 하나의 알림만 읽기.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fixture, owner, worker } from './project-fixture.mjs';

const database = () => {
  const sql = new DatabaseSync(':memory:');
  for (const f of readdirSync('drizzle').filter((n) => n.endsWith('.sql')).sort()) sql.exec(readFileSync('drizzle/' + f, 'utf8'));
  return sql;
};
const plan = (sql, query) => sql.prepare('EXPLAIN QUERY PLAN ' + query).all().map((r) => r.detail).join(' | ');

test('찾는 길 · 자주 도는 질문은 알림·실행 기록·확인 기록을 통째로 훑지 않는다', (t) => {
  const sql = database();
  t.after(() => sql.close());
  const cases = [
    ['한 번 보는 신호만', "SELECT event_id FROM ieum_attention WHERE owner='o' AND kind IN ('file','returned_out','late')", /ieum_attention_kind \(owner=\? AND kind=\?\)/],
    ['업무 하나의 알림만', "SELECT max(seen) FROM ieum_attention WHERE owner='o' AND scope='job' AND item_id=7 AND role='duet' AND kind IN ('job','report')", /ieum_attention_item \(owner=\? AND scope=\? AND item_id=\? AND role=\?\)/],
    ['비서가 마지막으로 본 때', "SELECT max(seen) FROM ieum_attention WHERE owner='o' AND role='duet'", /ieum_attention_(?:came|gone) \(owner=\? AND role=\?\)/],
    ['비서에게 마지막으로 온 때', "SELECT max(at) FROM ieum_attention WHERE owner='o' AND role='duet' AND scope!='guidance'", /ieum_attention_came \(owner=\? AND role=\?\)/],
    ['비서의 일이 마지막으로 끝난 때', "SELECT max(done) FROM ieum_attention WHERE owner='o' AND role='duet' AND scope!='guidance'", /ieum_attention_gone \(owner=\? AND role=\?\)/],
    ['오래된 실행 기록 지우기', 'DELETE FROM ieum_connect_run WHERE at<100', /ieum_connect_run_at \(at<\?\)/],
    ['비서의 마지막 실행', "SELECT outcome FROM ieum_connect_run WHERE owner='o' AND role='duet' AND outcome<>'skipped' ORDER BY at DESC,id DESC LIMIT 1", /ieum_connect_run_role \(owner=\? AND role=\?\)/],
    ['비서가 마지막으로 확인한 때', "SELECT max(at) FROM ieum_checkin WHERE owner='o' AND role='duet' AND via<>'webmcp'", /ieum_checkin_role \(owner=\? AND role=\?\)/],
    ['경로별 마지막 통합 확인', "SELECT id FROM ieum_checkin WHERE owner='o' AND kind='integrated' AND role='duet' AND via='mcp' ORDER BY at DESC,id DESC LIMIT 1", /ieum_checkin_kind \(owner=\? AND kind=\? AND role=\? AND via=\?\)/],
  ];
  for (const [name, query, want] of cases) {
    const got = plan(sql, query);
    assert.match(got, want, name + ' → ' + got);
    assert.doesNotMatch(got, /TEMP B-TREE/, name + ' · 따로 줄 세우지 않는다 → ' + got);
  }
});

test('저장소 한도 · 하루 한도를 넘으면 로그인 탓이 아니라 저장소가 쉬는 중이라고 알리고 언제 풀리는지 말한다', async (t) => {
  const f = fixture(t);
  const before = await f.request('/api/state');
  assert.equal(before.status, 200);
  const prepare = f.env.DB.prepare;
  f.env.DB.prepare = () => { throw new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue."); };
  t.after(() => { f.env.DB.prepare = prepare; });
  const res = await f.request('/api/state');
  assert.equal(res.status, 503);
  const body = await res.json();
  assert.equal(body.code, 'storage_limit');
  assert.match(body.error, /저장소.*하루.*한도/);
  assert.match(body.error, /오전 9시/);
  assert.doesNotMatch(body.error, /로그인/);
});

test('지침 확인 · 경로마다 가장 최근 전달 한 줄만 내고, 지침 기록과 통합 확인이 같은 때면 지침 기록을 낸다', async (t) => {
  const f = fixture(t);
  const add = (role, at, via, revision, kind = 'integrated') =>
    f.sql.prepare('INSERT INTO ieum_checkin(owner,role,at,kind,via,scheduled,ready,revision) VALUES(?,?,?,?,?,1,1,?)').run(owner, role, at, kind, via, revision);
  add('duet', 100, 'mcp', 'old'); add('duet', 300, 'mcp', 'new'); add('duet', 200, 'mcp', 'mid');
  add('duet', 250, 'oauth', 'side'); add('duet', 900, 'mcp', 'manual', 'manual');
  add('muse', 400, 'mcp', 'check');
  f.sql.prepare('INSERT INTO ieum_guidance(owner,role,via,revision,sent_at) VALUES(?,?,?,?,?)').run(owner, 'muse', 'mcp', 'sent', 400);
  f.sql.prepare('INSERT INTO ieum_guidance(owner,role,via,revision,sent_at) VALUES(?,?,?,?,?)').run(owner, 'dots', 'account', 'only', 50);
  const { agents } = await f.api('/api/live', { action: 'overview' });
  const of = (role) => agents.find((a) => a.role === role).instructions;
  assert.deepEqual(of('duet').channels.map((c) => [c.via, c.revision, c.sent_at]), [['mcp', 'new', 300], ['oauth', 'side', 250]]);
  assert.deepEqual([of('duet').sent_revision, of('duet').via], ['new', 'mcp']);
  assert.deepEqual(of('muse').channels.map((c) => [c.via, c.revision, c.sent_at]), [['mcp', 'sent', 400]]);
  assert.deepEqual(of('dots').channels.map((c) => [c.via, c.revision]), [['account', 'only']]);
  assert.deepEqual(of('grok').channels, []);
});

// 저장소 한도를 흉내 낸다. only를 주면 그 문장에만 한도 오류를 낸다. 돌려주는 함수를 부르면 다시 열린다.
// 예) storageDown(t, f, (q) => /ieum_job/.test(q)) → 업무 표를 읽고 쓸 때만 거절
const limitError = "D1_ERROR: Your account has exceeded D1's free tier daily row read limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue.";
function storageDown(t, f, only = () => true) {
  const db = f.env.DB, prepare = db.prepare;
  db.prepare = (query) => {
    if (only(query)) throw new Error(limitError);
    return prepare.call(db, query);
  };
  const up = () => { db.prepare = prepare; };
  t.after(up);
  return up;
}
const bearer = (key) => ({ Authorization: 'Bearer ' + key });

test('저장소 한도 · 비서와 PC 도구가 묻는 길도 503으로 까닭을 말하고 다시 올 때(Retry-After)를 알려 준다', async (t) => {
  const f = fixture(t);
  const { key } = await f.api('/api/key', { role: 'duet' });
  const { token } = await f.api('/api/rest', { action: 'issue', role: 'duet', revision: null });
  const call = { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'ieum_list', arguments: {} } };
  assert.equal((await f.request('/api/v1/duet/poll', undefined, bearer(token))).status, 200);
  const up = storageDown(t, f);
  // 한도는 UTC 0시(한국 오전 9시)에 풀린다. 그때까지 남은 초를 알려 준다.
  const rested = async (res, what) => {
    assert.equal(res.status, 503, what);
    const wait = Number(res.headers.get('retry-after')), left = 86400 - (Math.floor(Date.now() / 1000) % 86400);
    assert.ok(Number.isInteger(wait) && wait > 0 && wait <= 86400 && Math.abs(wait - left) <= 2, what + ' Retry-After: ' + res.headers.get('retry-after'));
    return res.json();
  };
  const poll = await rested(await f.request('/api/v1/duet/poll', undefined, bearer(token)), '정기 조회');
  assert.equal(poll.code, 'storage_limit');
  assert.match(poll.error, /저장소.*하루 한도.*오전 9시/);
  assert.ok(poll.retry_after_seconds > 0);
  const v2 = await rested(await f.request('/api/v2/tools/ieum_list', {}, bearer(key)), 'REST v2');
  assert.deepEqual([v2.ok, v2.code], [false, 'storage_limit']);
  assert.match(v2.error, /오전 9시/);
  const mcp = await rested(await f.request('/bridge', call, bearer(key)), 'MCP');
  assert.deepEqual([mcp.jsonrpc, mcp.id, mcp.error.data.code], ['2.0', 7, 'storage_limit']);
  assert.match(mcp.error.message, /저장소.*하루 한도.*오전 9시/);
  for (const body of [poll, v2, mcp]) assert.doesNotMatch(JSON.stringify(body), /D1_ERROR|exceeded|로그인/);
  up();
  assert.equal((await f.request('/api/v1/duet/poll', undefined, bearer(token))).status, 200, '저장소가 열리면 그대로 된다');
});

test('저장소 한도 · 도구를 실행하다 한도에 걸리면 비서가 읽을 수 있는 글로 까닭을 답한다', async (t) => {
  const f = fixture(t);
  const { key } = await f.api('/api/key', { role: 'duet' });
  storageDown(t, f, (query) => /\bieum_job\b/.test(query));
  const res = await f.request('/bridge', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ieum_list', arguments: {} } }, bearer(key));
  assert.equal(res.status, 200);
  const { result } = await res.json();
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /저장소.*하루 한도.*오전 9시/);
  assert.doesNotMatch(result.content[0].text, /D1_ERROR|exceeded|처리 상태를 확인/);
});

// 저장소가 읽은 줄 수를 알려 주는 것처럼 꾸민다(D1은 답마다 meta.rows_read를 싣는다).
// 예) metered(f, 1000) → 질문 하나에 1,000줄을 읽은 것으로 센다. texts에는 지나간 질문이 쌓인다.
const metered = (f, each) => {
  const raw = f.env.DB, texts = [];
  const wrap = (s) => ({
    st: s,
    bind: (...a) => wrap(s.bind(...a)),
    first: (c) => s.first(c),
    all: async () => { const r = await s.all(); return { ...r, meta: { ...r.meta, rows_read: each.n, rows_written: 0 } }; },
    run: async () => { const r = await s.run(); return { ...r, meta: { ...r.meta, rows_read: each.n, rows_written: 1 } }; },
  });
  f.env.DB = { prepare: (text) => { texts.push(text); return wrap(raw.prepare(text)); }, batch: (list) => raw.batch(list.map((x) => x.st ?? x)) };
  return texts;
};

test('저장소 사용량 · 서버가 읽은 줄 수를 세어 하루치로 적고, 소유자 화면에 한도의 몇 %인지 알려 준다', async (t) => {
  const f = fixture(t), each = { n: 1000 };
  f.env.IEUM_DB_READ_LIMIT = '5000000';
  metered(f, each);
  const first = (await (await f.request('/api/state')).json()).storage;
  assert.equal(first.limit, 5000000);
  assert.ok(first.reads >= 1000, '방금 읽은 것도 센다 → ' + first.reads);
  assert.equal(first.saving, false);
  assert.match(first.resets, /오전 9시/);
  // 많이 읽으면(2만 줄 이상) 하루치 표에 적는다. 예) 질문 하나가 30,000줄
  each.n = 30000;
  await f.request('/api/state');
  const row = f.sql.prepare('SELECT day,reads FROM ieum_storage_day').get();
  assert.match(row.day, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(row.reads >= 30000, '하루치 표 → ' + row.reads);
  each.n = 0;
  const later = (await (await f.request('/api/state')).json()).storage;
  assert.ok(later.reads >= row.reads && later.percent >= 1, later.reads + '줄 · ' + later.percent + '%');
  // 한도를 모르는 설치(ChatGPT Sites)에는 몇 %인지 말하지 않는다
  delete f.env.IEUM_DB_READ_LIMIT;
  const sites = (await (await f.request('/api/state')).json()).storage;
  assert.equal(sites.limit, 0);
  assert.equal(sites.percent, null);
});

test('절약 · 읽기만 하는 조회는 1분 안에 바뀐 것이 없으면 자동 진행을 다시 돌리지 않고, 한도의 80%를 넘으면 아예 돌리지 않는다', async (t) => {
  const f = fixture(t), each = { n: 0 };
  f.env.IEUM_DB_READ_LIMIT = '5000000';
  const texts = metered(f, each);
  const sweeps = async () => { texts.length = 0; const s = (await (await f.request('/api/state')).json()).storage; return [texts.filter((x) => x.includes("SELECT event_id FROM ieum_attention WHERE owner=? AND scope!='guidance' AND done IS NULL")).length, s]; };
  assert.equal((await sweeps())[0], 1, '처음에는 자동 진행을 돌린다');
  assert.equal((await sweeps())[0], 0, '바로 다시 물으면 돌리지 않는다');
  // 무언가 바뀌면(업무를 새로 만들면) 다시 돌린다
  await f.api('/api/jobs', { request_id: 'reads-1', title: '읽기 줄이기 확인', source: '확인', roles: ['duet'] });
  assert.equal((await sweeps())[0], 1, '바뀐 뒤에는 다시 돌린다');
  // 오늘 410만 줄(82%)을 읽었으면 절약 모드
  f.sql.prepare("INSERT INTO ieum_storage_day(day,reads,writes,queries) VALUES(?,?,0,0) ON CONFLICT(day) DO UPDATE SET reads=excluded.reads").run(new Date().toISOString().slice(0, 10), 4100000);
  await f.api('/api/jobs', { request_id: 'reads-2', title: '절약 모드 확인', source: '확인', roles: ['duet'] });
  const [n, storage] = await sweeps();
  assert.equal(storage.saving, true);
  assert.ok(storage.percent >= 82);
  assert.equal(n, 0, '절약 모드에서는 읽기만 하는 조회가 자동 진행을 돌리지 않는다');
});

test('5분 점검 · 마지막으로 돈 때를 적어 두고 소유자 화면에 알려 준다', async (t) => {
  const f = fixture(t);
  assert.equal((await (await f.request('/api/state')).json()).storage.beat, null, '한 번도 안 돌았으면 없음');
  const waits = [];
  await worker.scheduled({ scheduledTime: Date.now() }, f.env, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  const beat = f.sql.prepare("SELECT at,note FROM ieum_beat WHERE name='cron'").get();
  assert.ok(Math.abs(beat.at - Date.now() / 1000) < 60);
  assert.equal(beat.note, null, '건너뛴 것이 없으면 비워 둔다');
  await f.api('/api/jobs', { request_id: 'beat-1', title: '점검 기록 확인', source: '확인', roles: ['duet'] });
  assert.equal((await (await f.request('/api/state')).json()).storage.beat.at, beat.at);
});

test('저장소 한도 · 비서와 PC 도구가 기다릴 수 있게 언제 풀리는지 초로도 알려 준다', async (t) => {
  const f = fixture(t);
  f.env.DB.prepare = () => { throw new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit."); };
  const res = await f.request('/api/state');
  const wait = Number(res.headers.get('retry-after'));
  assert.ok(wait >= 1 && wait <= 86400, 'Retry-After → ' + res.headers.get('retry-after'));
  assert.equal((await res.json()).retry_after_seconds, wait);
});
