// 저장소 읽기 줄이기: Cloudflare D1 무료 요금은 하루에 읽을 수 있는 줄 수가 정해져 있다(500만 줄).
// 자주 도는 질문이 표를 통째로 훑지 않고 찾는 길(색인)로 가는지, 한도를 넘었을 때 까닭을 바로 말하는지 본다.
// 예) 알림 345줄 가운데 ‘한 번 보는 신호’ 30줄만 읽기, 업무 하나의 알림만 읽기.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fixture, owner } from './project-fixture.mjs';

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
