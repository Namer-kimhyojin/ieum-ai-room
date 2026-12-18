import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { account, fixture, other } from './project-fixture.mjs';

const source = readFileSync('ui/connection-check.js', 'utf8');
const probe = runInNewContext(source + '\nprobeOAuthDiscovery', { URL });
const site = 'https://ieum.example.invalid';
const path = '/muse-work/bridge';
test('external OAuth discovery omits credentials and detects a private site login gate', async () => {
  const response = () => new Response('<html>Sign in</html>', {
    status: 401, headers: { 'content-type': 'text/html' },
  });
  const signal = AbortSignal.timeout(1000);
  assert.equal(await probe(async (url, options) => {
    assert.equal(url.href, site + '/.well-known/oauth-protected-resource' + path);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.signal, signal);
    return response();
  }, site, path, signal), 'blocked');
  assert.equal(await probe(async () => Response.json({
    resource: site + path, authorization_servers: [site + '/muse-work'],
  }), site, path), 'reachable');
  assert.equal(await probe(async () => Response.json({
    resource: 'https://elsewhere.example/muse-work/bridge', authorization_servers: [site],
  }), site, path), 'error');
  assert.equal(await probe(async () => ({ type: 'opaqueredirect' }), site, path), 'redirect');
});

test('OAuth 연결 점검 대화상자는 없고 백그라운드 도달 확인만 남는다(막힘·이동일 때만 경고)', () => {
  assert.doesNotMatch(source, /dialog\(|showConnectionCheck|api\('connectioncheck'/);
  const reach = runInNewContext(source + '\n({ oauthReach, oauthReachWarning })', { URL, role: 'owner', state: { compose_workspace: 'w' } });
  reach.oauthReach.key = 'owner/w';
  reach.oauthReach.roles = { muse: 'blocked', duet: 'reachable' };
  assert.equal(reach.oauthReachWarning('muse'), '사이트 로그인 화면이 외부 OAuth 요청을 막고 있습니다 · 공개 범위 확인 필요');
  assert.equal(reach.oauthReachWarning('duet'), '');
  reach.oauthReach.roles = { muse: 'error' };
  assert.equal(reach.oauthReachWarning('muse'), '', '일시 오류는 경고하지 않음');
  reach.oauthReach.key = 'owner/other';
  reach.oauthReach.roles = { muse: 'blocked' };
  assert.equal(reach.oauthReachWarning('muse'), '', '다른 협업실 결과는 쓰지 않음');
});

test('connection diagnostics reads only this owner’s grant and REST timing without saving activity', async (t) => {
  const f = fixture(t);
  const cookie = await f.browser('duet');
  const empty = await f.api('/api/connectioncheck', {});
  assert.deepEqual(empty.muse, { oauth: null, last_rest: null });
  assert.equal(empty.duet.oauth, null);
  assert.deepEqual(empty.duet.trigger, { ready: false, configured: false, valid: false, enabled: true });
  await f.denied('/role-api/connectioncheck', {}, cookie, 403);
  await f.denied('/api/connectioncheck', { role: 'muse' }, undefined, 400);
  f.sql.prepare("INSERT INTO ieum_rest_native(owner, role, polls, last_poll) VALUES(?, 'muse', 1, ?)").run(other, 12345);
  assert.equal((await f.api('/api/connectioncheck', {}, account(other))).muse.last_rest, 12345);
  assert.equal((await f.api('/api/connectioncheck', {})).muse.last_rest, null);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM ieum_checkin').get().n, 0);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM ieum_claude_delivery').get().n, 0);
});
