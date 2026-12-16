import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compileFunction } from 'node:vm';
import { account, fixture, other, owner, sha } from './project-fixture.mjs';

const source = (file) => readFileSync('worker/' + file + '.js', 'utf8');
const { trackProgress, progressLog, autoMetrics } = compileFunction(
  source('index').split('const cookie =')[0] +
    '\n' +
    ['duet-debate', 'recovery', 'bridge', 'metrics'].map(source).join('\n') +
    '\nreturn {trackProgress,progressLog,autoMetrics};',
)();
const agent = (s, role) => s.roles.find((r) => r.role === role);
const task = (roles = ['dots'], extra = {}) => ({
  title: '민감한 제목',
  source: '개인 원문',
  request_id: crypto.randomUUID(),
  workflow: 'sequential',
  roles,
  ...extra,
});
function sample(t) {
  const f = fixture(t);
  let at = 2_000_000_000;
  t.mock.method(Date, 'now', () => at * 1000);
  const db = f.env.DB;
  const metrics = (who = owner) => autoMetrics(db, who);
  const mark = (id, role, stage, via, scope = 'job', who = owner) =>
    trackProgress(db, who, scope, id, role, stage, via);
  return { f, db, metrics, mark, tick: (n) => (at += n), now: () => at };
}
test('성과 · 같은 단계의 최초 신호만 저장하고 계정·자료·경로를 분리한다', async (t) => {
  const { db, mark, tick, now } = sample(t);
  const start = now();
  await Promise.all([mark(1, 'dots', 'accepted', 'account'), mark(1, 'dots', 'accepted', 'account')]);
  tick(5);
  await mark(1, 'dots', 'accepted', 'mcp');
  await mark(1, 'dots', 'working', 'mcp');
  await mark(1, 'owner', 'compiled', 'system');
  await mark(1, 'owner', 'closed', 'owner', 'debate');
  await mark(1, 'duet', 'accepted', 'oauth', 'job', other);
  await mark(1, 'owner', 'compiled', 'token-data');
  await mark(1, 'duet', 'reported', 'token-data');
  await mark(1, 'forged', 'reviewed', 'owner');
  await mark(1, 'owner', 'untrusted', 'owner');
  await mark(1, 'owner', 'closed', 'owner', 'unknown');
  await mark(-1, 'owner', 'closed', 'owner');
  const list = await progressLog(db, owner, 'job', 1);
  assert.deepEqual(
    list.map((e) => ({ ...e })),
    [
      { role: 'dots', stage: 'accepted', via: 'account', at: start },
      { role: 'dots', stage: 'working', via: 'mcp', at: now() },
      { role: 'owner', stage: 'compiled', via: 'system', at: now() },
    ],
  );
  assert.equal((await progressLog(db, owner, 'debate', 1))[0].stage, 'closed');
  assert.equal((await progressLog(db, other, 'job', 1))[0].role, 'duet');
  assert.deepEqual(await progressLog(db, owner, 'job', -1), []);
  assert.equal(db.prepare('SELECT count(*) FROM ieum_progress').first('count(*)'), 5);
  const failure = {
    prepare() {
      throw new Error('private database failure');
    },
  };
  const warning = t.mock.method(console, 'warn', () => {});
  await assert.doesNotReject(trackProgress(failure, owner, 'job', 1, 'dots', 'submitted', 'account'));
  assert.equal(warning.mock.callCount(), 1);
  assert.doesNotMatch(JSON.stringify(warning.mock.calls[0].arguments), /private database failure/);
});
test('성과 · 직접 접수와 완료 사이만 계산하고 대리 제출·사용자 승인 및 자동 취합은 별도 집계한다', async (t) => {
  const { f, mark, tick, metrics } = sample(t);
  const { id } = await f.api('/api/jobs', task());
  const assisted = await f.api('/api/jobs', task(['duet']));
  const approved = await f.api('/api/jobs', task(['muse']));
  await f.api('/api/jobs', task(['duet'], { workflow: 'parallel' }));
  await f.api('/api/jobs', task(), account(other));
  await mark(id, 'dots', 'accepted', 'account');
  await mark(assisted.id, 'duet', 'accepted', 'oauth');
  await mark(approved.id, 'muse', 'working', 'mcp');
  tick(35);
  const submit = f.client('dots', '/mcp', 'ieum_submit_dots', account(owner));
  await submit({ id, version: 1, text: '검증 결과' });
  await mark(id, 'dots', 'submitted', 'account');
  await mark(id, 'owner', 'compiled', 'system');
  await f.api('/api/result', { role: 'duet', id: assisted.id, version: 1, text: '소유자 대신 작성' });
  await mark(assisted.id, 'duet', 'submitted', 'owner');
  await f.api('/api/result', { role: 'muse', id: approved.id, version: 1, text: '승인', reviewed: true });
  const pending = await metrics();
  assert.equal(pending.jobs.automatic, 3);
  assert.equal(pending.jobs.ready, 3);
  assert.equal(pending.jobs.unattended, null);
  assert.equal(pending.jobs.interventions, 2);
  assert.equal(agent(pending, 'duet').accepted, 1);
  assert.equal(agent(pending, 'duet').submitted, 0);
  assert.equal(agent(pending, 'duet').average_seconds, null);
  assert.equal(agent(pending, 'dots').submitted, 1);
  assert.equal(agent(pending, 'dots').average_seconds, 35);
  assert.equal(agent(pending, 'pickle').assigned, 3);
  await mark(id, 'pickle', 'accepted', 'browser');
  tick(27);
  await f.api('/role-api/final', { id, version: 2, text: '피클 보고' }, await f.browser('pickle'));
  await mark(id, 'pickle', 'reported', 'browser');
  await f.api('/api/review', { id, action: 'confirm' });
  await mark(id, 'owner', 'closed', 'owner');
  const final = await metrics();
  assert.equal(final.jobs.ready, 2);
  assert.equal(final.jobs.reported, 1);
  assert.equal(final.jobs.closed, 1);
  assert.equal(final.jobs.interventions, 2);
  assert.equal(final.jobs.unattended, null);
  assert.equal(agent(final, 'pickle').average_seconds, 27);
  assert.equal((await metrics(other)).jobs.automatic, 1);
  assert.doesNotMatch(JSON.stringify(final), /민감한|개인 원문|피클 보고|검증 결과|test-owner/);
  await f.api('/api/flow', { id: assisted.id, version: 2, action: 'issue', text: '피클 단계 중지' });
  assert.equal((await metrics()).jobs.ready, 1);
});
test('성과 · 완료된 점검 구간만 집계하며 급격한 수동 조회나 재시도 자체를 무인 완료로 보지 않는다', async (t) => {
  const { f, metrics, tick } = sample(t);
  const dots = f.client('dots', '/mcp', 'ieum_checkin_dots', account(owner));
  const next = f.client('dots', '/mcp', 'ieum_next_dots', account(owner));
  await f.api('/api/monitor', { role: 'dots', interval_minutes: 15, external_confirmed: true });
  await dots({ scheduled: true });
  await dots({ scheduled: true });
  assert.equal(agent(await metrics(), 'dots').expected, null);
  tick(990);
  const { id } = await f.api('/api/jobs', task());
  await f.api('/api/flow', { id, version: 1, action: 'issue', text: '중단 사유' });
  tick(301);
  const before = await metrics();
  assert.equal(before.recovery.attempted, 0);
  assert.equal(before.recovery.recovered, 0);
  assert.equal(agent(before, 'dots').scheduled, 1);
  assert.equal(agent(before, 'dots').expected, 1);
  assert.equal(agent(before, 'duet').scheduled, null);
  const work = await next({});
  assert.equal(work.job.id, id);
  assert.equal((await metrics()).recovery.attempted, 1);
  assert.equal((await metrics()).recovery.recovered, 0);
  const submit = f.client('dots', '/mcp', 'ieum_submit_dots', account(owner));
  await submit({ id, version: work.job.flow.version, text: '완료' });
  await dots({});
  tick(1510);
  const done = await metrics();
  assert.equal(agent(done, 'dots').expected, 3);
  assert.equal(agent(done, 'dots').scheduled, 1);
  assert.equal(done.recovery.recovered, 1);
  assert.equal(done.jobs.unattended, null);
  assert.equal((await metrics(other)).recovery.attempted, 0);
  assert.equal((await metrics()).recovery.attempted, 1);
});
test('성과 · 토론 투표와 발언을 구분하고 공유 권한이 있는 최신 파일을 모두 전달한 경우만 센다', async (t) => {
  const { f, metrics } = sample(t);
  const { id } = await f.api('/api/jobs', task(['duet', 'dots']));
  const file = (a) => f.api('/api/files', a);
  const shared = {
    id,
    kind: 'source',
    roles: ['duet', 'dots'],
    name: '비공개 자료.txt',
    text: '파일의 본문',
    op: 'write',
  };
  const first = (await file(shared)).file;
  const current = (await file({ ...shared, previous_id: first.file_id })).file;
  await file({
    op: 'link',
    id,
    name: '바로가기',
    roles: ['duet', 'dots'],
    drive_url: 'https://drive.google.com/file/d/example/view',
  });
  const { key } = await f.api('/api/key', { role: 'duet' });
  const duet = (name) => f.client('duet', '/bridge', name, { Authorization: 'Bearer ' + key });
  await duet('ieum_files')({ op: 'text', file_id: first.file_id });
  await duet('ieum_files')({ op: 'read', file_id: current.file_id, limit: 1 });
  const snapshot = async (role) => {
    const { files, received, debates, spoken } = agent(await metrics(), role);
    return [files, received, debates, spoken];
  };
  assert.deepEqual(await snapshot('dots'), [0, 0, 0, 0]);
  assert.deepEqual(await snapshot('duet'), [1, 0, 0, 0]);
  await duet('ieum_files')({ op: 'read', file_id: current.file_id, offset: 1 });
  assert.deepEqual(await snapshot('duet'), [1, 1, 0, 0]);
  await file({ op: 'share', file_id: current.file_id, roles: ['dots'] });
  assert.deepEqual(await snapshot('duet'), [0, 0, 0, 0]);
  const debate = await f.api('/api/debate', {
    action: 'create',
    participants: ['pickle', 'duet', 'dots'],
    options: ['오전', '오후'],
    rounds: 1,
    consent: true,
    goal: '선택',
    title: '주제',
    request_id: crypto.randomUUID(),
  });
  const admin = (a) => f.api('/api/debate', { id: debate.id, ...a });
  const bytes = Buffer.from('교육 자료');
  const { upload_id } = await admin({
    action: 'file_begin',
    name: '자료.txt',
    size: bytes.length,
    sha256: sha(bytes),
    consent: true,
  });
  await admin({ action: 'file_chunk', upload_id, index: 0, data: bytes.toString('base64') });
  const {
    file: { file_id },
  } = await admin({ action: 'file_finish', upload_id });
  assert.deepEqual(await snapshot('duet'), [1, 0, 1, 0]);
  const read = await duet('ieum_debate_brief')({ id: debate.id });
  assert.deepEqual(await snapshot('duet'), [1, 1, 1, 0]);
  await duet('ieum_debate')({
    action: 'vote',
    ...read.vote_args,
    choice: 0,
    score: 4,
    text: '오전 제안',
    reviewed_file_ids: [file_id],
  });
  assert.deepEqual(await snapshot('duet'), [1, 1, 1, 0]);
  assert.equal(agent(await metrics(), "duet").voted, 1);
  const fresh = await duet('ieum_debate_brief')({ id: debate.id });
  await duet('ieum_debate_speak')({ ...fresh.speak_args, text: '발언' });
  assert.deepEqual(await snapshot('duet'), [1, 1, 1, 1]);
  assert.deepEqual(await snapshot('dots'), [1, 0, 1, 0]);
  assert.deepEqual(await snapshot('muse'), [0, 0, 0, 0]);
  assert.equal(agent(await metrics(other), 'duet').files, 0);
  await admin({ action: 'file_remove', file_id, consent: true });
  assert.deepEqual(await snapshot('duet'), [0, 0, 1, 1]);
});

test('성과 · 실제 닷츠 계정 도구의 접수와 제출은 본인 관리 화면에만 한 번씩 표시된다', async (t) => {
  const { f, tick } = sample(t);
  const { id } = await f.api('/api/jobs', task());
  const params = { action: 'detail', scope: 'job', id };
  const metrics = async (who = owner) =>
    (await f.api('/api/autonomy', { action: 'overview' }, account(who))).metrics;
  const log = async () => (await f.api('/api/autonomy', params)).log;
  const browser = await f.browser('dots');
  await f.denied('/role-api/autonomy', { action: 'overview' }, browser);
  await f.denied('/role-api/autonomy', params, browser);
  await f.denied('/api/autonomy', params, account(other));
  assert.equal((await metrics(other)).jobs.automatic, 0);
  assert.equal(agent(await metrics(), 'dots').accepted, 0);
  const next = f.client('dots', '/mcp', 'ieum_next_dots', account(owner));
  const submit = f.client('dots', '/mcp', 'ieum_submit_dots', account(owner));
  await next({});
  tick(13);
  await next({});
  tick(7);
  const entry = { id, version: 1, text: '검토 내용' };
  await submit(entry);
  await submit(entry);
  const rows = await log();
  const feed = async who => (await f.api('/api/automation',{action:'overview'},account(who))).progress;
  assert.deepEqual(await feed(other),[]);
  assert.ok((await feed(owner)).some(e=>e.role==='dots' && e.scope==='job' && e.id===id && e.stage==='submitted'));
  assert.doesNotMatch(JSON.stringify(await feed(owner)),/검토 내용|개인 원문|민감한 제목|test-owner/);
  const direct = rows.filter((r) => r.role === 'dots');
  assert.equal(direct.filter((r) => r.stage === 'accepted').length, 1);
  assert.equal(direct.filter((r) => r.stage === 'submitted').length, 1);
  assert.ok(direct.every((r) => r.via === 'account'));
  assert.ok(rows.every((r, i) => !i || r.at >= rows[i - 1].at));
  assert.deepEqual(rows, await log());
  assert.doesNotMatch(JSON.stringify(rows), /검토 내용|개인 원문|민감한 제목|test-owner/);
  const result = await metrics();
  assert.equal(agent(result, 'dots').accepted, 1);
  assert.equal(agent(result, 'dots').submitted, 1);
  assert.equal(agent(result, 'dots').average_seconds, 20);
  assert.equal(result.jobs.unattended, null);
  assert.equal(result.jobs.ready, 1);
  assert.equal(result.jobs.interventions, 0);
});
