import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import worker from '../dist/server/index.js';

const site = 'https://room.example';
const team = 'ieum-test.cloudflareaccess.com';
const aud = 'a'.repeat(64);
const owner = 'owner@example.com';
const enc = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');

function database() {
  const sql = new DatabaseSync(':memory:');
  for (const f of fs.readdirSync('drizzle').filter((n) => n.endsWith('.sql')))
    sql.exec(fs.readFileSync('drizzle/' + f, 'utf8'));
  const DB = {
    prepare(s) {
      const st = sql.prepare(s);
      return {
        bind: (...args) => ({
          first: () => st.get(...args),
          all: () => ({ results: st.all(...args) }),
          run: () => st.run(...args),
        }),
      };
    },
    batch: async (list) => list.map((st) => st.all()),
  };
  return { sql, DB };
}
async function keyPair() {
  return crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
}
async function sign(privateKey, claims, kid = 'k1') {
  const body = enc({ alg: 'RS256', kid, typ: 'JWT' }) + '.' + enc(claims);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, new TextEncoder().encode(body));
  return body + '.' + Buffer.from(sig).toString('base64url');
}

const signer = await keyPair();
const stranger = await keyPair();
const jwk = { ...(await crypto.subtle.exportKey('jwk', signer.publicKey)), kid: 'k1' };
let certFetches = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url) === 'https://' + team + '/cdn-cgi/access/certs') {
    certFetches++;
    return Response.json({ keys: [jwk] });
  }
  return realFetch(url, init);
};

const now = () => Math.floor(Date.now() / 1000);
const claims = (extra = {}) => ({ iss: 'https://' + team, aud: [aud], email: owner, sub: 'u1', exp: now() + 600, iat: now(), ...extra });
const accessEnv = (DB, extra = {}) => ({
  DB,
  IEUM_AUTH: 'access',
  ACCESS_TEAM_DOMAIN: team,
  ACCESS_AUD: aud,
  IEUM_OWNER_EMAIL: 'Owner@Example.com, second@example.com',
  ...extra,
});
async function call(env, path, { token, spoof, body } = {}) {
  const headers = body ? { 'Content-Type': 'application/json', Origin: site } : {};
  if (token) headers['Cf-Access-Jwt-Assertion'] = token;
  if (spoof) headers['oai-authenticated-user-id'] = spoof;
  const r = await worker.fetch(
    new Request(site + path, { method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body) }),
    env,
  );
  return { status: r.status, data: await r.json() };
}

test('Access 모드는 위조한 로그인 헤더를 지우고 검증한 소유자만 받는다', async () => {
  const { DB } = database();
  const env = accessEnv(DB);
  const spoofed = await call(env, '/api/state', { spoof: 'oai-attacker' });
  assert.equal(spoofed.status, 401);
  assert.equal(spoofed.data.error, '소유자 계정으로 로그인하세요.');
  assert.equal((await call(env, '/api/state')).status, 401);
  const ok = await call(env, '/api/state', { token: await sign(signer.privateKey, claims()) });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.ok(Array.isArray(ok.data.jobs));
});

test('Access 모드는 서명·발급자·대상·만료·소유자가 틀린 토큰을 거절한다', async () => {
  const { DB } = database();
  const env = accessEnv(DB);
  const bad = [
    await sign(stranger.privateKey, claims()),
    await sign(signer.privateKey, claims({ iss: 'https://other.cloudflareaccess.com' })),
    await sign(signer.privateKey, claims({ aud: ['b'.repeat(64)] })),
    await sign(signer.privateKey, claims({ exp: now() - 120 })),
    await sign(signer.privateKey, claims({ nbf: now() + 600 })),
    await sign(signer.privateKey, claims({ email: 'intruder@example.com' })),
    await sign(signer.privateKey, claims({ email: undefined })),
    (await sign(signer.privateKey, claims())).replace(/\.[^.]+$/, '.AAAA'),
    'not-a-jwt',
    enc({ alg: 'none', kid: 'k1' }) + '.' + enc(claims()) + '.',
  ];
  for (const token of bad) assert.equal((await call(env, '/api/state', { token, spoof: 'x' })).status, 401, token.slice(0, 40));
});

test('Access 모드는 이메일로 소유자를 정해 같은 사람의 업무를 이어서 보여 준다', async () => {
  const { sql, DB } = database();
  const env = accessEnv(DB);
  const job = { title: '가상 예시', source: '확정 시각 14시', request_id: 'access-test', roles: ['duet'] };
  const first = await call(env, '/api/jobs', { token: await sign(signer.privateKey, claims()), body: job });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.deepEqual(sql.prepare('SELECT DISTINCT owner FROM ieum_job').all().map((r) => r.owner), ['cf:' + owner]);
  // A different identity provider subject with the same email is the same owner.
  const again = await call(env, '/api/state', { token: await sign(signer.privateKey, claims({ sub: 'u2', email: 'OWNER@example.com' })) });
  assert.equal(again.data.jobs.length, 1);
  const second = await call(env, '/api/state', { token: await sign(signer.privateKey, claims({ email: 'second@example.com' })) });
  assert.equal(second.data.jobs.length, 0);
});

test('Access 설정이 빠지거나 인증 방식이 잘못되면 503으로 멈춘다', async () => {
  const { DB } = database();
  const token = await sign(signer.privateKey, claims());
  assert.equal((await call(accessEnv(DB, { ACCESS_AUD: '' }), '/api/state', { token })).status, 503);
  assert.equal((await call(accessEnv(DB, { IEUM_OWNER_EMAIL: '' }), '/api/state', { token })).status, 503);
  assert.equal((await call(accessEnv(DB, { ACCESS_TEAM_DOMAIN: 'evil.example.com' }), '/api/state', { token })).status, 503);
  assert.equal((await call(accessEnv(DB, { IEUM_AUTH: 'none' }), '/api/state', { token })).status, 503);
});

test('알 수 없는 키 번호로는 인증서를 분당 한 번까지만 다시 받는다', async () => {
  const { DB } = database();
  const env = accessEnv(DB);
  await call(env, '/api/state', { token: await sign(signer.privateKey, claims()) });
  const before = certFetches;
  for (let i = 0; i < 5; i++)
    assert.equal((await call(env, '/api/state', { token: await sign(signer.privateKey, claims(), 'unknown' + i) })).status, 401);
  assert.ok(certFetches - before <= 1, String(certFetches - before));
});

test('IEUM_AUTH가 없으면 기존 ChatGPT Sites 로그인 헤더를 그대로 쓴다', async () => {
  const { DB } = database();
  const missing = await call({ DB }, '/api/state');
  assert.equal(missing.status, 401);
  assert.equal(missing.data.error, 'ChatGPT로 로그인하세요.');
  assert.equal((await call({ DB }, '/api/state', { spoof: 'sites-owner' })).status, 200);
  assert.equal((await call({ DB, IEUM_AUTH: 'sites' }, '/api/state', { spoof: 'sites-owner' })).status, 200);
});
