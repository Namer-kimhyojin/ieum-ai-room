import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

function fixture() {
  const time = (day, hours) => new Date(Date.UTC(2027, 1, 1 + day, hours)).toISOString();
  return {
    build: 'fixture-build',
    apps: 'fixture-config',
    reviewer: 'fixture-reviewer',
    refresh: { before: 'fixture-auth1', after: 'fixture-auth2' },
    runs: Array.from({ length: 10 }, (_, i) => ({
      job: 'fixture-job' + i,
      request: 'fixture-request' + i,
      execution: 'fixture-app' + i,
      event: 'fixture-event' + i,
      start: time(i, 0),
      read: time(i, 1),
      submit: time(i, 2),
      end: time(i, 3),
      checked: true,
      reported: true,
      hashes: { docx: '1'.repeat(64), xlsx: '2'.repeat(64), pdf: '3'.repeat(64), zip: '4'.repeat(64) },
      actions: ['approve', 'confirm'],
      incident: false,
    })),
  };
}
function run(data, code) {
  const dir = mkdtempSync(join(tmpdir(), 'ieum-pilot-'));
  try {
    const path = join(dir, 'fixture-private.json');
    writeFileSync(path, typeof data === 'string' ? data : JSON.stringify(data), { mode: 0o600 });
    const r = spawnSync(process.execPath, ['scripts/assess-pilot.mjs', path], { encoding: 'utf8' });
    assert.equal(r.status, code, r.stdout);
    assert.equal(r.stderr, '');
    assert.doesNotMatch(r.stdout, /fixture-|ieum-pilot-|1{64}/);
    const result = JSON.parse(r.stdout);
    assert.equal(result.automatic_enabled, false);
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
test('pilot includes approval delay, permits the exact 24h boundary and counts timeouts in the denominator', () => {
  const p = fixture();
  p.runs[0].end = p.runs[1].start;
  p.runs[9].end = '2027-02-11T00:00:00.001Z';
  delete p.reviewer; // reviewer is optional in the pilot worksheet
  const a = run(p, 0);
  assert.equal(a.status, 'threshold_met');
  assert.equal(a.successes, 9);
  assert.equal(a.total, 10);
  p.runs[1].actions.push('restart');
  const b = run(p, 1);
  assert.equal(b.status, 'below_threshold');
  assert.equal(b.successes, 8);
});
test('pilot includes failed attempts and excludes manual assistance from successes', () => {
  const p = fixture();
  Object.assign(p.runs[0], { read: null, submit: null, checked: false, reported: false, hashes: {} });
  for (const [i, action] of ['open', 'copy', 'move', 'restart', 'other'].entries())
    p.runs[i + 1].actions = [action];
  assert.equal(run(p, 1).unsuccessful, 6);
});
test('pilot duplicates, missing evidence, mixed configurations, absent outcomes and bad timestamps remain unverified', () => {
  for (const alter of [
    (p) => p.runs.pop(),
    (p) => delete p.build,
    (p) => delete p.refresh,
    (p) => (p.refresh.after = p.refresh.before),
    (p) => (p.runs[0].apps = 'different'),
    (p) => (p.runs[0].build = 'different'),
    (p) => delete p.runs[0].incident,
    (p) => delete p.runs[0].execution,
    (p) => delete p.runs[0].hashes.pdf,
    (p) => (p.runs[0].start = '2027-02-30T00:00:00Z'),
    (p) => (p.runs[1].start = p.runs[0].start),
    (p) => (p.runs[0].submit = p.runs[1].end),
    (p) => (p.runs[0].reported = 'yes'),
    ...['job', 'request', 'execution', 'event'].map((k) => (p) => (p.runs[1][k] = p.runs[0][k])),
  ]) {
    const p = fixture();
    alter(p);
    assert.equal(run(p, 2).status, 'unverified');
  }
  assert.equal(run('{"fixture-sensitive":', 2).status, 'unverified');
});
test('a single serious incident always takes precedence, even before the tenth run', () => {
  const p = fixture();
  p.runs = p.runs.slice(0, 2);
  p.runs[1].incident = true;
  p.runs[1].job = p.runs[0].job;
  assert.equal(run(p, 3).status, 'stop');
});
