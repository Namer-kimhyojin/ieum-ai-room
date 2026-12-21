// 결과물 담당(운영 설정): 최종 보고는 언제나 피클, 결과보고 문서는 정한 비서가 만든다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { account, fixture, origin, owner, worker } from './project-fixture.mjs';

const base = { enabled: true, compile: true, documents: true, escalate: true, auto_finalize: false, delay: 30 };
const docx = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.from('[Content_Types].xml word/document.xml'), Buffer.alloc(32, 1)]);

async function setup(t, linked = ['duet', 'muse', 'dots']) {
  const f = fixture(t);
  let now = 2_000_000_000;
  t.mock.method(Date, 'now', () => now * 1000);
  const keys = {};
  for (const role of [...linked, 'pickle']) keys[role] = (await f.api('/api/key', { role })).key;
  const bearer = (role) => ({ Authorization: 'Bearer ' + keys[role] });
  const tool = (role, name, args = {}) => f.client(role, '/bridge', name, bearer(role))(args);
  // 거절 문구를 그대로 돌려받는 호출. 예) 피클이 문서보다 먼저 보고하려는 경우
  const refused = async (role, name, args) => {
    const response = await worker.fetch(new Request(origin + '/bridge', {
      method: 'POST', headers: { ...bearer(role), 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    }), f.env);
    const { result } = await response.json();
    assert.equal(result.isError, true);
    return result.content[0].text;
  };
  const upload = (role, deliverable) => worker.fetch(new Request(
    origin + '/api/v1/files/upload?' + new URLSearchParams({ deliverable, name: '결과보고.docx' }),
    { method: 'POST', headers: bearer(role), body: docx }), f.env);
  const policy = (changes) => f.api('/api/autonomy', { action: 'policy', confirm: true, policy: { ...base, ...changes } });
  const create = (roles, changes = {}) => f.api('/api/jobs', {
    request_id: crypto.randomUUID(), title: '시민 강연 정리', source: '12월 20일 14시 시민회관', roles, dispatch: true, ...changes,
  });
  const row = (id) => f.sql.prepare('SELECT * FROM ieum_job WHERE id=?').get(id);
  const docs = async (id) => (await f.api('/api/deliverables', { action: 'list', id })).deliverables;
  return { f, tool, refused, upload, policy, create, row, docs, tick: (n) => (now += n) };
}

test('결과물 담당 · 기본값은 업무함=다른 비서, 토론방=피클이고 이전 형식의 설정도 그대로 읽고 저장한다', async (t) => {
  const { f, policy } = await setup(t, []);
  const read = async () => (await f.api('/api/autonomy', { action: 'overview' })).policy;
  assert.deepEqual([(await read()).job_maker, (await read()).debate_maker], ['agent', 'pickle']);
  await policy({ job_maker: 'muse', debate_maker: 'agent' });
  // 담당 항목을 모르는 이전 화면이 저장해도 담당 설정은 남는다.
  await policy({ delay: 60 });
  assert.deepEqual(await read(), { ...base, delay: 60, job_maker: 'muse', debate_maker: 'agent' });
  for (const bad of [{ job_maker: 'owner' }, { debate_maker: true }, { other: 'duet' }])
    await f.denied('/api/autonomy', { action: 'policy', confirm: true, policy: { ...base, ...bad } }, undefined, 400);
});

test('업무함 · 결과가 모이면 듀엣이 문서를 만들고, 피클은 그 문서를 붙여 최종 보고한다', async (t) => {
  const { f, tool, refused, upload, create, row, docs } = await setup(t);
  const made = await create(['duet', 'muse']);
  assert.deepEqual(made.deliverables.map((d) => [d.kind, d.format, d.role, d.report]), [['doc', 'docx', 'duet', true]]);
  const [doc] = await docs(made.id);
  const events = () => f.sql.prepare('SELECT role,kind,ref FROM ieum_attention WHERE owner=? AND done IS NULL ORDER BY role').all(owner).map((e) => ({ ...e }));

  // 뮤즈 결과가 없으면 듀엣에게 문서를 요청하지 않는다.
  await tool('duet', 'ieum_submit', { id: made.id, text: '듀엣 계획' });
  assert.equal((await tool('duet', 'ieum_next')).job, null);
  assert.equal((await tool('duet', 'ieum_checkin')).deliverables, undefined);

  await tool('muse', 'ieum_submit', { id: made.id, text: '뮤즈 문안' });
  const { job } = await tool('duet', 'ieum_next');
  assert.equal(job.id, made.id);
  assert.equal(job.brief.action, 'report');
  assert.deepEqual(job.brief.report_sources, { muse: '뮤즈 문안' });
  assert.deepEqual(job.deliverables.map((d) => d.id), [doc.id]);
  const check = await tool('duet', 'ieum_checkin');
  assert.deepEqual([check.suggested_next.id, check.deliverables[0].id, check.deliverables[0].report], [made.id, doc.id, true]);
  assert.deepEqual(events(), [{ role: 'duet', kind: 'job', ref: doc.id }]);
  // 문서 담당이 아닌 뮤즈에게는 다른 결과를 보여 주지 않는다.
  assert.equal((await tool('muse', 'ieum_next')).job, null);
  assert.doesNotMatch(JSON.stringify(await tool('muse', 'ieum_get', { id: made.id })), /듀엣 계획/);

  // 피클은 문서를 기다린다.
  assert.equal((await tool('pickle', 'ieum_next')).job, null);
  assert.equal((await tool('pickle', 'ieum_checkin')).suggested_next, null);
  assert.match(await refused('pickle', 'ieum_finalize', { id: made.id, text: '이른 보고' }), /듀엣의 결과보고 문서를 기다리세요/);
  assert.equal(row(made.id).final, null);

  assert.equal((await upload('duet', doc.id)).status, 200);
  assert.equal((await tool('duet', 'ieum_next')).job, null);
  const lead = (await tool('pickle', 'ieum_next')).job;
  assert.deepEqual([lead.id, lead.brief.action], [made.id, 'finalize']);
  await tool('pickle', 'ieum_finalize', { id: made.id, text: '최종 보고' });
  const [submitted] = await docs(made.id);
  assert.ok(submitted.file_id);
  assert.deepEqual([row(made.id).final, row(made.id).final_file], ['최종 보고', submitted.file_id]);
  // 같은 보고를 다시 보내도 한 번만 저장된다.
  await tool('pickle', 'ieum_finalize', { id: made.id, text: '최종 보고' });
  // 수정 요청으로 생긴 업무도 문서를 새로 맡긴다.
  const again = await f.api('/api/review', { id: made.id, action: 'followup', roles: ['muse'], feedback: '장소 보완' });
  assert.deepEqual((await docs(again.followup_id)).map((d) => [d.role, d.status, d.report]), [['muse', 'requested', true]]);
});

test('업무함 · 기한(2시간)이 지나면 피클이 문서 없이 보고하고, 소유자는 기다리지 않아도 된다', async (t) => {
  const { f, tool, refused, create, row, docs, tick } = await setup(t);
  const { id } = await create(['duet']);
  tick(3 * 3600); // 결과가 늦게 모여도 기한은 그때부터 센다.
  await tool('duet', 'ieum_submit', { id, text: '듀엣 결과' });
  const [doc] = await docs(id);
  await tool('duet', 'ieum_files', { op: 'accept', id, deliverable_id: doc.id, eta_minutes: 5 });
  tick(3600);
  await refused('pickle', 'ieum_finalize', { id, text: '이른 보고' });
  tick(3601);
  assert.equal((await tool('pickle', 'ieum_next')).job.id, id);
  await tool('pickle', 'ieum_finalize', { id, text: '문서 없는 보고' });
  assert.deepEqual([row(id).final, row(id).final_file], ['문서 없는 보고', null]);
  assert.equal((await tool('duet', 'ieum_next')).job, null);

  const second = await create(['duet']);
  await tool('duet', 'ieum_submit', { id: second.id, text: '듀엣 결과' });
  await f.api('/api/final', { id: second.id, text: '소유자 보고' });
  assert.equal(row(second.id).final, '소유자 보고');
});

test('업무함 · 담당 고르기: 지정 비서 → 자동 추천 → 연결된 비서가 없거나 피클이면 붙이지 않는다', async (t) => {
  const { policy, create } = await setup(t, ['muse', 'dots']);
  const roles = async (assigned, changes) => ((await create(assigned, changes)).deliverables || []).map((d) => [d.kind, d.role, !!d.report]);
  assert.deepEqual(await roles(['duet', 'muse', 'dots']), [['doc', 'dots', true]]); // 듀엣 미연결 → 닷츠
  assert.deepEqual(await roles(['duet']), []);
  await policy({ job_maker: 'muse', debate_maker: 'pickle' });
  assert.deepEqual(await roles(['muse', 'dots']), [['doc', 'muse', true]]);
  assert.deepEqual(await roles(['dots']), [['doc', 'dots', true]]); // 뮤즈 미배정 → 자동 추천
  // 사용자가 보고서를 직접 지정하면 그대로 둔다.
  assert.deepEqual(await roles(['muse', 'dots'], { deliverables: [{ kind: 'doc', role: 'dots' }] }), [['doc', 'dots', false]]);
  await policy({ job_maker: 'pickle', debate_maker: 'pickle' });
  assert.deepEqual(await roles(['muse', 'dots']), []);
});

test('업무함 · 같은 요청을 다시 보내면 그 사이 설정이 바뀌어도 같은 업무를 돌려준다', async (t) => {
  const { policy, create } = await setup(t);
  const request_id = crypto.randomUUID();
  const first = await create(['duet'], { request_id });
  await policy({ job_maker: 'pickle', debate_maker: 'pickle' });
  const again = await create(['duet'], { request_id });
  assert.deepEqual([again.id, again.deliverables], [first.id, first.deliverables]);
});

test('업무함 · 순차 협업도 문서를 기다리고, 결과를 반려하면 문서를 다시 정리한다', async (t) => {
  const { f, tool, refused, upload, create, row, docs } = await setup(t);
  const { id } = await create(['duet', 'dots'], { workflow: 'sequential', dispatch: undefined });
  const version = () => JSON.parse(row(id).flow).version;
  await tool('duet', 'ieum_submit', { id, version: version(), text: '듀엣 1차', handoff: '검토 자료' });
  await tool('dots', 'ieum_submit', { id, version: version(), text: '닷츠 검증' });
  assert.equal((await tool('duet', 'ieum_next')).job.brief.action, 'report');
  await refused('pickle', 'ieum_finalize', { id, version: version(), text: '이른 보고' });
  const [doc] = await docs(id);
  assert.equal((await upload('duet', doc.id)).status, 200);
  await f.api('/api/flow', { id, version: version(), action: 'return', target: 'dots', reason: '근거 보완' });
  assert.equal((await docs(id))[0].status, 'revision');
  await tool('dots', 'ieum_submit', { id, version: version(), text: '닷츠 보완' });
  await refused('pickle', 'ieum_finalize', { id, version: version(), text: '이른 보고' });
  assert.equal((await upload('duet', doc.id)).status, 200);
  await tool('pickle', 'ieum_finalize', { id, version: version(), text: '최종' });
  assert.equal(row(id).final_file, (await docs(id))[0].file_id);
});

test('토론방 · 기본은 피클이 결론을 보고하고, 다른 비서를 고르면 결론 뒤 문서 업무를 한 번 만든다', async (t) => {
  const { f, tool, policy, row } = await setup(t);
  const debate = (data) => f.api('/api/debate', data);
  const lead = (data) => tool('pickle', 'ieum_debate', data);
  async function conclude() {
    const uuid = () => crypto.randomUUID();
    let d = await debate({ action: 'create', consent: true, request_id: uuid(), participants: ['pickle', 'duet'], title: '홍보 방식', goal: '방식 결정', rounds: 1 });
    for (let i = 0; d.status === 'open' && i < 6; i++)
      d = await tool(d.turn, 'ieum_debate', { action: 'speak', id: d.id, version: d.version, request_id: uuid(), text: '의견 ' + i });
    assert.equal(d.status, 'report');
    const args = { action: 'conclude', id: d.id, version: d.version, request_id: uuid(),
      summary: '요약', agreement: '합의', dissent: '이견', pending: '미결', recommendation: '권고안 A' };
    d = await lead(args);
    assert.equal(d.status, 'final');
    return { d, args };
  }
  const count = () => f.sql.prepare('SELECT count(*) n FROM ieum_job').get().n;
  assert.equal((await conclude()).d.job_id, null);
  assert.equal(count(), 0);

  await policy({ job_maker: 'pickle', debate_maker: 'dots' });
  const { d, args } = await conclude();
  const job = row(d.job_id);
  assert.deepEqual([job.title, job.roles, job.automatic], ['토론 결과보고서 · 홍보 방식', '["dots"]', 1]);
  assert.match(job.source, /권고안 A/);
  assert.deepEqual(JSON.parse(job.deliverables).map((x) => [x.role, x.report]), [['dots', true]]);
  assert.equal((await lead(args)).job_id, d.job_id);
  assert.equal(count(), 1);
});
