// GitHub 자동 업데이트(Cloudflare 설치본): 사용자의 비공개 저장소 Actions가 공식 저장소의 가장 새 태그로
// scripts/update-cloudflare.mjs를 실행한다. 데이터 구조가 바뀌는 버전은 예약 실행에서 자동으로 바꾸지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { autoUpdate, summaryText } from '../scripts/github-update.mjs';

const found = (mode, ieum = [], files = []) => ({ mode, from: '1.25.0', to: mode === 'current' ? '1.25.0' : '1.27.0', worker: 'ieum', migrations: { ieum, 'ieum-files': files }, custom: [] });
function runner(check, applied = { mode: 'updated' }) {
  const calls = [];
  const run = async (step, approvedFrom) => {
    calls.push([step, approvedFrom ?? null]);
    return step === 'check' ? check : { ...check, ...applied };
  };
  return { calls, run };
}

test('GitHub 자동 업데이트 · 이미 최신이면 확인만 하고 끝낸다', async () => {
  const r = runner(found('current'));
  const out = await autoUpdate({ want: 'update', scheduled: true, run: r.run });
  assert.equal(out.mode, 'current');
  assert.deepEqual(r.calls, [['check', null]]);
  assert.match(out.text, /이미 최신 버전입니다 \(1\.25\.0\)/);
});

test('GitHub 자동 업데이트 · check를 고르면 새 버전이 있어도 바꾸지 않는다', async () => {
  const r = runner(found('update-available', ['0048_next.sql']));
  const out = await autoUpdate({ want: 'check', scheduled: false, run: r.run });
  assert.equal(out.mode, 'update-available');
  assert.deepEqual(r.calls, [['check', null]]);
  assert.match(out.text, /새 버전 1\.27\.0[\s\S]*지금 1\.25\.0[\s\S]*데이터 구조 변경 1개[\s\S]*Run workflow[\s\S]*update/);
});

test('GitHub 자동 업데이트 · 예약 실행은 데이터 구조가 바뀌지 않는 버전만 바꾼다', async () => {
  // 데이터 구조 변경 없음 → 확인한 버전 그대로 동의해 바꾼다.
  const plain = runner(found('update-available'));
  const done = await autoUpdate({ want: 'update', scheduled: true, run: plain.run });
  assert.equal(done.mode, 'updated');
  assert.deepEqual(plain.calls, [['check', null], ['apply', '1.25.0']]);
  assert.match(done.text, /1\.25\.0에서 1\.27\.0으로 바꿨습니다/);
  // 데이터 구조 변경 있음 → 기다린다(오류 아님).
  const risky = runner(found('update-available', ['0048_next.sql'], ['0003_more.sql']));
  const wait = await autoUpdate({ want: 'update', scheduled: true, run: risky.run });
  assert.equal(wait.mode, 'waiting');
  assert.deepEqual(risky.calls, [['check', null]]);
  assert.match(wait.text, /데이터 구조 변경 2개[\s\S]*자동으로 바꾸지 않았습니다[\s\S]*Actions → 이음 자동 업데이트 → Run workflow[\s\S]*update/);
  // IEUM_AUTO_MIGRATE=yes면 데이터 구조 변경도 자동으로 바꾼다.
  const auto = runner(found('update-available', ['0048_next.sql']));
  assert.equal((await autoUpdate({ want: 'update', scheduled: true, autoMigrate: true, run: auto.run })).mode, 'updated');
  assert.deepEqual(auto.calls, [['check', null], ['apply', '1.25.0']]);
  // 사람이 Run workflow에서 update를 고르면 데이터 구조 변경이 있어도 바꾼다.
  const manual = runner(found('update-available', ['0048_next.sql']));
  assert.equal((await autoUpdate({ want: 'update', scheduled: false, run: manual.run })).mode, 'updated');
});

test('GitHub 자동 업데이트 · 잘못된 선택과 실패는 오류로 알린다', async () => {
  await assert.rejects(autoUpdate({ want: 'all', run: async () => found('current') }), /check 또는 update/);
  await assert.rejects(
    autoUpdate({ want: 'update', run: async (step) => { if (step === 'apply') throw Error('배포하다 멈췄습니다'); return found('update-available'); } }),
    /배포하다 멈췄습니다/,
  );
});

test('GitHub 자동 업데이트 · 요약은 한국어로 쓰고 협업실 주소나 데이터베이스 ID를 넣지 않는다', () => {
  const text = summaryText({ mode: 'updated', text: '1.25.0에서 1.27.0으로 바꿨습니다.', from: '1.25.0', to: '1.27.0', migrations: 1 });
  assert.match(text, /^## 이음 자동 업데이트/);
  assert.match(text, /지금 버전 \| 1\.25\.0/);
  assert.match(text, /데이터 구조 변경 \| 1개/);
  assert.doesNotMatch(text, /workers\.dev|https?:\/\//);
});

const flow = readFileSync('downloads/ieum-update.yml', 'utf8');
test('GitHub 자동 업데이트 · 워크플로 파일은 공식 저장소 태그만 받고 권한을 최소로 둔다', () => {
  // 공식 저장소의 활성 워크플로가 아니다(이 저장소 Actions에서 돌지 않는다).
  assert.ok(!existsSync('.github/workflows/ieum-update.yml'));
  assert.match(flow, /^name: 이음 자동 업데이트$/m);
  assert.match(flow, /schedule:\n\s+- cron: '17 18 \* \* \*'/);
  assert.match(flow, /workflow_dispatch:[\s\S]*want:[\s\S]*options: \[check, update\][\s\S]*default: check/);
  assert.match(flow, /^permissions:\n  contents: read$/m);
  assert.match(flow, /concurrency:\n\s+group: ieum-update\n\s+cancel-in-progress: false/);
  assert.match(flow, /git ls-remote --tags --refs https:\/\/github\.com\/Namer-kimhyojin\/ieum-ai-room\.git/);
  assert.match(flow, /grep -E '\^v\[0-9\]\+\\\.\[0-9\]\+\\\.\[0-9\]\+\$'/);
  assert.match(flow, /repository: Namer-kimhyojin\/ieum-ai-room\n\s+ref: \$\{\{ steps\.latest\.outputs\.tag \}\}\n\s+persist-credentials: false/);
  assert.match(flow, /node-version: 24/);
  assert.match(flow, /npm ci/);
  assert.match(flow, /node scripts\/github-update\.mjs/);
  for (const name of ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'IEUM_ORIGIN']) assert.match(flow, new RegExp('\\$\\{\\{ secrets\\.' + name + ' \\}\\}'), name);
  assert.match(flow, /IEUM_AUTO_MIGRATE: \$\{\{ vars\.IEUM_AUTO_MIGRATE \}\}/);
  assert.match(flow, /WANT: \$\{\{ inputs\.want \|\| 'update' \}\}/);
  assert.match(flow, /upload-artifact@v4[\s\S]*path: ieum-update\.json[\s\S]*retention-days: 30/);
  assert.doesNotMatch(flow, /pull_request|issue_comment|contents: write|\bwrite-all\b/);
  // 내 주소나 계정 값이 파일에 없다(예시 주소만).
  assert.doesNotMatch(flow, /\bieum\.(?!내계정\.)[a-z0-9-]+\.workers\.dev/);
});

test('GitHub 자동 업데이트 · 설명서 다운로드와 안내에 들어간다', () => {
  assert.match(readFileSync('scripts/pages.py', 'utf8'), /downloads\/ieum-update\.yml/);
  const doc = readFileSync('docs/cloudflare.md', 'utf8');
  assert.match(doc, /## GitHub로 자동 업데이트하기/);
  assert.match(doc, /비공개/);
  assert.match(doc, /\.github\/workflows\/ieum-update\.yml/);
  assert.match(doc, /D1[^\n]*편집/);
  assert.match(doc, /ChatGPT Sites[^\n]*(안 됩니다|쓸 수 없습니다)/);
});

test('자동 업데이트 · 버전 뒤 조사는 소리에 맞춘다 (1.26.1로, 1.27.0으로, 1.27.3으로)', async () => {
  const { toVersion } = await import('../scripts/github-update.mjs');
  assert.deepEqual(['1.26.1', '1.27.0', '1.27.3', '1.27.2', '2.0.6', '1.28.7'].map(toVersion), ['1.26.1로', '1.27.0으로', '1.27.3으로', '1.27.2로', '2.0.6으로', '1.28.7로']);
});
