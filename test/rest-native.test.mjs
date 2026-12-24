// Exercise the existing browser grant and Muse work resource on the configured
// origin. The shared fixture uses only in-memory data and forbids network calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { account, fixture, owner, other, sha, worker } from './project-fixture.mjs';

const issuer = readFileSync('worker/oauth.js', 'utf8').match(/^const oauthIssuer = '([^']+)'/m)[1];
const pickle = '/role-api/pickle/';
const muse = '/muse-work/bridge';
const auth = (token) => ({ Authorization: 'Bearer ' + token });
const marked = (token, action = 'check') => ({ ...auth(token), 'X-Ieum-Poll': action });
const get = (f, path, headers, base = issuer) => worker.fetch(new Request(base + path, { headers }), f.env);
const issue = (f, role) => f.api('/api/rest', { role, action: 'issue', revision: null });
async function status(f, role, who = owner) {
  const { rest } = await f.api('/api/automation', { action: 'overview' }, account(who));
  return rest.find((item) => item.role === role);
}
function setup(t) {
  const f = fixture(t);
  let now = 2_000_000_000;
  t.mock.method(Date, 'now', () => now * 1000);
  f.tick = () => (now += 300);
  f.snapshot = () =>
    [
      'ieum_job',
      'ieum_attention',
      'ieum_progress',
      'ieum_checkin',
      'ieum_automation_window',
      'ieum_monitor',
      'ieum_guidance',
      'ieum_rest_poll',
    ].map((table) => f.sql.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all());
  return f;
}
function grant(f, { work = true, scope, who = owner, expires = 3600 } = {}) {
  const table = work ? 'ieum_muse_work' : 'ieum_muse_trial';
  const client = work ? 'ieum-muse-work' : 'ieum-muse-status';
  const token = (work ? 'imwa_' : 'ima_') + randomBytes(40).toString('hex');
  const now = Date.now() / 1000;
  f.sql
    .prepare(
      'INSERT INTO ' +
        table +
        '(request_hash,owner,client_id,redirect_uri,scope,challenge,pending_until,issued,access_hash,access_until) VALUES(?,?,?,?,?,?,0,?,?,?)',
    )
    .run(
      crypto.randomUUID(),
      who,
      client,
      'local',
      scope ?? (work ? 'ieum.muse.work' : 'ieum.muse.status'),
      'local',
      now,
      sha(token),
      now + expires,
    );
  return token;
}
async function ok(response, role, scheduled) {
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  const data = await response.json();
  assert.equal(data.role, role);
  assert.equal(data.scheduled, scheduled);
  assert.equal(data.checked_at, Date.now() / 1000);
  assert.equal(data.poll_after_seconds, 300);
  assert.ok(data.revision);
  assert.doesNotMatch(
    JSON.stringify(data),
    /test-owner|unrelated-owner|가상 원문|가상 제목|token|cookie|access_hash/,
  );
  return data;
}
async function deny(response) {
  const r = await response;
  assert.ok(r.status >= 400 && r.status < 500, 'expected rejection, received ' + r.status);
}
const job = () => ({
  request_id: crypto.randomUUID(),
  title: '가상 제목',
  source: '가상 원문',
  roles: ['muse'],
});

test('REST · 피클 브라우저의 시험과 예약은 별도 키 조회와 같은 신호를 반환하고 기록은 분리한다', async (t) => {
  const f = setup(t);
  const cookie = await f.browser('pickle');
  const { id } = await f.api('/role-api/jobs', job(), cookie);
  await f.api('/api/result', { id, role: 'muse', reviewed: true, text: '가상 원문' });
  const key = await issue(f, 'pickle');
  const dedicated = await ok(await get(f, '/api/v1/pickle/check', auth(key.token)), 'pickle', false);
  const before = f.snapshot();
  const check = await ok(await get(f, pickle + 'check', cookie), 'pickle', false);
  assert.deepEqual(check, dedicated);
  assert.deepEqual(check.next, { scope: 'job', id });
  assert.equal(check.needs_attention, true);
  const tested = await status(f, 'pickle');
  assert.equal(tested.native.last_test, check.checked_at);
  assert.equal(tested.native.last_poll, null);
  assert.equal(tested.native.polls, 0);
  const at = f.tick();
  const poll = await ok(await get(f, pickle + 'poll', cookie), 'pickle', true);
  assert.equal(poll.ready, 1);
  const current = await status(f, 'pickle');
  assert.equal(current.native.last_poll, at);
  assert.equal(current.native.polls, 1);
  assert.equal(current.polls, 0);
  assert.equal(current.last_poll, null);
  assert.equal(current.revision, key.revision);
  assert.deepEqual(f.snapshot(), before);
  await f.api('/api/browseroff', { role: 'pickle' });
  await deny(get(f, pickle + 'poll', cookie));
  await ok(await get(f, '/api/v1/pickle/poll', auth(key.token)), 'pickle', true);
});

test('REST · 피클 전용 브라우저 역할과 승인 상태를 확인하고 키나 다른 세션으로 대체하지 않는다', async (t) => {
  const f = setup(t);
  const cookie = await f.browser('pickle');
  const wrong = await f.browser('duet');
  const key = await issue(f, 'pickle');
  for (const headers of [{}, account(owner), wrong, auth(key.token), auth(grant(f))])
    await deny(get(f, pickle + 'check', headers));
  await deny(get(f, pickle + 'poll?role=pickle', cookie));
  f.sql.prepare("UPDATE ieum_link SET browser_write=0 WHERE role='pickle' AND owner=?").run(owner);
  // A legacy approval still authenticates the browser for the read-only signal.
  await ok(await get(f, pickle + 'check', cookie), 'pickle', false);
  const { native: legacy } = await status(f, 'pickle');
  assert.equal(legacy.last_test, Date.now() / 1000);
  const fresh = await f.browser('pickle');
  await deny(get(f, pickle + 'check', cookie));
  await f.api('/api/revoke', { role: 'pickle' });
  await deny(get(f, pickle + 'check', fresh));
  const { native } = await status(f, 'pickle');
  assert.equal(native.last_test, legacy.last_test);
  assert.equal(native.polls, 0);
});

test('REST · 뮤즈 업무용 OAuth에서만 인증한 계정의 신호를 읽고 정식 조회나 승인을 대신하지 않는다', async (t) => {
  const f = setup(t);
  const token = grant(f, { scope: 'ieum.muse.work offline_access' });
  const peer = grant(f, { who: other });
  const browser = await f.browser('pickle');
  const { id } = await f.api('/role-api/jobs', job(), browser);
  const before = f.snapshot();
  const check = await ok(await get(f, muse, marked(token)), 'muse', false);
  assert.deepEqual(check.next, { scope: 'job', id });
  assert.equal(check.ready, 1);
  assert.equal((await ok(await get(f, muse, marked(peer)), 'muse', false)).needs_attention, false);
  const at = f.tick();
  const poll = await ok(await get(f, muse, marked(token, 'poll')), 'muse', true);
  assert.equal(poll.needs_attention, true);
  assert.deepEqual(before, f.snapshot());
  const current = await status(f, 'muse');
  assert.equal(current.revision, null);
  assert.equal(current.last_test, null);
  assert.equal(current.polls, 0);
  assert.equal(current.native.last_test, check.checked_at);
  assert.equal(current.native.last_poll, at);
  assert.equal(current.native.polls, 1);
  assert.equal((await status(f, 'muse', other)).native.polls, 0);
  const key = await issue(f, 'muse');
  const dedicated = await ok(await get(f, '/api/v1/muse/poll', auth(key.token)), 'muse', true);
  assert.deepEqual(dedicated, poll);
  await f.api('/api/museworkoff', { role: 'muse' });
  await deny(get(f, muse, marked(token)));
  await ok(await get(f, '/api/v1/muse/check', auth(key.token)), 'muse', false);
});

test('REST · 뮤즈 토큰의 리소스, 조회 표시, 범위, 만료와 OAuth 폐기를 검증한다', async (t) => {
  const f = setup(t);
  const token = grant(f);
  const trial = grant(f, { work: false });
  const key = await issue(f, 'muse');
  assert.equal((await get(f, muse, auth(token))).status, 405);
  await deny(get(f, muse, marked(token, 'other')));
  await deny(get(f, muse, marked(token), 'https://unrelated.example'));
  await deny(get(f, muse + '?poll=check', marked(token)));
  await deny(get(f, '/muse/bridge', marked(token)));
  await deny(get(f, '/muse/bridge', marked(trial)));
  await deny(get(f, '/api/v1/muse/check', auth(token)));
  await deny(get(f, muse, { ...marked(token), 'X-Ieum-Key': key.token }));
  for (const bad of [key.token, trial, grant(f, { scope: 'ieum.muse.status' }), grant(f, { expires: 0 })])
    await deny(get(f, muse, marked(bad)));
  const { native } = await status(f, 'muse');
  assert.equal(native.last_test, null);
  assert.equal(native.polls, 0);
  await ok(await get(f, muse, marked(token)), 'muse', false);
  const body = new URLSearchParams({ client_id: 'ieum-muse-work', token }).toString();
  const revoke = await worker.fetch(
    new Request(issuer + '/muse-work/revoke', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': String(Buffer.byteLength(body)),
      },
      body,
    }),
    f.env,
  );
  assert.equal(revoke.status, 200);
  await deny(get(f, muse, marked(token, 'poll')));
});

test('REST · 꺼 둔 뮤즈가 앱 로그인으로 조회해도 키로 조회할 때와 같이 꺼졌다고 알린다', async (t) => {
  const f = setup(t);
  await f.api('/api/jobs', { ...job(), roles: ['muse', 'dots'] });
  const token = grant(f), key = await issue(f, 'muse');
  await f.api('/api/roleswitch', { action: 'set', role: 'muse', enabled: false });
  for (const action of ['check', 'poll']) {
    const off = await get(f, muse, marked(token, action)), same = await get(f, '/api/v1/muse/' + action, auth(key.token));
    assert.deepEqual([off.status, await off.json()], [same.status, await same.json()]);
    assert.equal(off.status, 403);
  }
  assert.equal((await status(f, 'muse')).native.last_poll, null, '꺼진 동안은 조회로 세지 않는다');
  await f.api('/api/roleswitch', { action: 'set', role: 'muse', enabled: true });
  await ok(await get(f, muse, marked(token, 'poll')), 'muse', true);
});

test('REST · 피클 조회 주소를 직접 열면 막은 채로 어느 링크를 누를지 알려 준다', async (t) => {
  const f = setup(t);
  const cookie = await f.browser('pickle');
  for (const [step, link] of [['check', '연결 시험'], ['poll', '예약 조회']]) {
    for (const site of ['none', 'cross-site']) {
      const r = await get(f, pickle + step, { ...cookie, 'Sec-Fetch-Site': site });
      assert.equal(r.status, 403);
      const { error } = await r.json();
      assert.match(error, /주소를 직접 열 수 없습니다/);
      assert.ok(error.includes('/agent#automation') && error.includes('‘' + link + '’'), error);
      // 안내에 적은 이름은 화면의 링크 이름과 같다
      assert.ok(readFileSync('ui/automation.js', 'utf8').includes(`href="${pickle}${step}">${link}</a>`));
    }
    assert.equal((await get(f, pickle + step, { ...cookie, 'Sec-Fetch-Site': 'same-origin' })).status, 200);
  }
});
