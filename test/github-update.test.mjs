// GitHub 자동 업데이트(Cloudflare 설치본): 사용자의 비공개 저장소 Actions가 공식 저장소의 가장 새 태그로
// scripts/update-cloudflare.mjs를 실행한다. 예약 실행은 새 표만 추가하는 버전까지 바꾸고, 이미 있는 표를 건드리는 버전은 기다린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { addsTablesOnly, autoUpdate, migrationText, summaryText } from '../scripts/github-update.mjs';

const found = (mode, ieum = [], files = []) => ({ mode, from: '1.25.0', to: mode === 'current' ? '1.25.0' : '1.50.0', worker: 'ieum', migrations: { ieum, 'ieum-files': files }, custom: [] });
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
  assert.match(out.text, /새 버전 1\.50\.0[\s\S]*지금 1\.25\.0[\s\S]*데이터 구조 변경 1개[\s\S]*Run workflow[\s\S]*update/);
});

test('GitHub 자동 업데이트 · 예약 실행은 이미 있는 표를 바꾸는 버전을 기다린다', async () => {
  // 데이터 구조 변경 없음 → 확인한 버전 그대로 동의해 바꾼다.
  const plain = runner(found('update-available'));
  const done = await autoUpdate({ want: 'update', scheduled: true, run: plain.run });
  assert.equal(done.mode, 'updated');
  assert.deepEqual(plain.calls, [['check', null], ['apply', '1.25.0']]);
  assert.match(done.text, /1\.25\.0에서 1\.50\.0으로 바꿨습니다/);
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

test('GitHub 자동 업데이트 · 직접 더한 연결이 있으면 바꾸지 않고 그 이름을 알린다', async () => {
  const r = runner({ ...found('update-available'), custom: ['BUCKET'] });
  // 확인만 할 때도 update를 고르라고 하지 않는다. 골라도 바뀌지 않는다
  const look = await autoUpdate({ want: 'check', run: r.run });
  assert.match(look.text, /BUCKET[\s\S]*AI에게/);
  assert.doesNotMatch(look.text, /'update'를 고르세요/);
  r.calls.length = 0;
  for (const scheduled of [true, false]) {
    const out = await autoUpdate({ want: 'update', scheduled, run: r.run });
    assert.equal(out.mode, 'waiting');
    assert.match(out.text, /BUCKET[\s\S]*AI에게/);
  }
  assert.deepEqual(r.calls, [['check', null], ['check', null]]);
});

test('GitHub 자동 업데이트 · 새 표만 추가하는 버전은 예약 실행도 저절로 바꾼다', async () => {
  const files = {
    '0048_add.sql': 'CREATE TABLE IF NOT EXISTS a (id INTEGER PRIMARY KEY);',
    '0049_column.sql': 'ALTER TABLE ieum_job ADD COLUMN x TEXT;',
    '0001_files.sql': 'CREATE TABLE b (id INTEGER);',
  };
  const asked = [];
  const read = (db, name) => { asked.push([db, name]); if (!files[name]) throw Error('없음'); return files[name]; };
  const go = async (ieum, more = []) => {
    const r = runner(found('update-available', ieum, more));
    return { out: await autoUpdate({ want: 'update', scheduled: true, run: r.run, read }), calls: r.calls };
  };
  const safe = await go(['0048_add.sql'], ['0001_files.sql']);
  assert.equal(safe.out.mode, 'updated');
  assert.deepEqual(safe.calls, [['check', null], ['apply', '1.25.0']]);
  assert.deepEqual(asked, [['ieum', '0048_add.sql'], ['ieum-files', '0001_files.sql']]);
  assert.match(safe.out.text, /새 표만 추가했고 기존 자료는 그대로입니다/);
  // 하나라도 이미 있는 표를 바꾸거나 파일을 읽지 못하면 기다린다.
  for (const list of [['0048_add.sql', '0049_column.sql'], ['0049_column.sql'], ['0050_missing.sql']]) {
    const r = await go(list);
    assert.equal(r.out.mode, 'waiting', list.join());
    assert.deepEqual(r.calls, [['check', null]]);
  }
  // 확인만 고르면 안전한 버전이어도 바꾸지 않는다.
  const look = runner(found('update-available', ['0048_add.sql']));
  assert.equal((await autoUpdate({ want: 'check', scheduled: false, run: look.run, read })).mode, 'update-available');
});

test('GitHub 자동 업데이트 · 새 표와 그 표의 색인만 안전하다고 본다', () => {
  for (const sql of [
    '-- 설명; DROP TABLE a\nCREATE TABLE IF NOT EXISTS a (id INTEGER);',
    'CREATE TABLE `a` (`id` integer, `s` text DEFAULT \'x; DROP\');\n--> statement-breakpoint\nCREATE UNIQUE INDEX `a_id` ON `a` (`id`);',
    '/* 설명 */ create table a (id integer); create index if not exists a_i on a(id)',
  ]) assert.equal(addsTablesOnly([sql]), true, sql);
  // 앞 파일에서 만든 표의 색인은 새 표의 색인이다.
  assert.equal(addsTablesOnly(['CREATE TABLE a (id INTEGER);', 'CREATE INDEX a_i ON a(id);']), true);
  for (const sql of [
    '', '-- 설명만',
    'ALTER TABLE a ADD COLUMN x TEXT;', 'DROP TABLE a;', 'UPDATE a SET x = 1;', 'DELETE FROM a;',
    "INSERT INTO a VALUES (1);", 'PRAGMA foreign_keys = OFF;',
    'CREATE TABLE a (id INTEGER); DROP TABLE b;',
    'CREATE TABLE a AS SELECT * FROM b;',
    'CREATE INDEX b_i ON b(id);', // 이미 있는 표의 색인
    'CREATE TRIGGER t AFTER INSERT ON a BEGIN DELETE FROM b; END;',
    "CREATE TABLE a (s TEXT DEFAULT '--'); DROP TABLE b;",
    "CREATE TABLE a (s TEXT DEFAULT '/*'); DROP TABLE b; /* */",
  ]) assert.equal(addsTablesOnly([sql]), false, sql);
  assert.equal(addsTablesOnly([]), false);
});

test('GitHub 자동 업데이트 · 실제 데이터 구조 파일을 읽어 가른다', () => {
  assert.equal(addsTablesOnly([migrationText('ieum', '0048_room_pause.sql')]), true);
  assert.equal(addsTablesOnly([migrationText('ieum', '0049_onedrive.sql')]), true);
  assert.equal(addsTablesOnly([migrationText('ieum', '0050_content.sql')]), true);
  assert.equal(addsTablesOnly([migrationText('ieum', '0053_manage.sql')]), true);
  assert.equal(addsTablesOnly([migrationText('ieum', '0045_push_usage.sql')]), true);
  assert.equal(addsTablesOnly([migrationText('ieum', '0047_plan_report.sql')]), false); // 열 추가
  assert.equal(addsTablesOnly([migrationText('ieum', '0037_security_hardening.sql')]), false); // 기존 자료 수정
  assert.match(migrationText('ieum-files', '0000_files.sql'), /CREATE TABLE/i);
  assert.throws(() => migrationText('ieum', '../package.json'));
});

test('GitHub 자동 업데이트 · 잘못된 선택과 실패는 오류로 알린다', async () => {
  await assert.rejects(autoUpdate({ want: 'all', run: async () => found('current') }), /check 또는 update/);
  await assert.rejects(
    autoUpdate({ want: 'update', run: async (step) => { if (step === 'apply') throw Error('배포하다 멈췄습니다'); return found('update-available'); } }),
    /배포하다 멈췄습니다/,
  );
});

test('GitHub 자동 업데이트 · 요약은 한국어로 쓰고 협업실 주소나 데이터베이스 ID를 넣지 않는다', () => {
  const text = summaryText({ mode: 'updated', text: '1.25.0에서 1.50.0으로 바꿨습니다.', from: '1.25.0', to: '1.50.0', migrations: 1 });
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
