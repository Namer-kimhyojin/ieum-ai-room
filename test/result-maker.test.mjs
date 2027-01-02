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

test('결과물 담당 · 기본값은 업무함=다른 비서, 의논방=피클이고 이전 형식의 설정도 그대로 읽고 저장한다', async (t) => {
  const { f, policy } = await setup(t, []);
  const read = async () => (await f.api('/api/autonomy', { action: 'overview' })).policy;
  assert.deepEqual([(await read()).job_maker, (await read()).debate_maker], ['agent', 'pickle']);
  await policy({ job_maker: 'muse', debate_maker: 'agent' });
  // 담당 항목을 모르는 이전 화면이 저장해도 담당 설정은 남는다.
  await policy({ delay: 60 });
  assert.deepEqual(await read(), { ...base, delay: 60, job_maker: 'muse', debate_maker: 'agent', manage: true, ask_hand: true, crew: 3 });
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

test('의논방 · 기본은 피클이 결론을 보고하고, 다른 비서를 고르면 결론 뒤 문서 업무를 한 번 만든다', async (t) => {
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

// ── 정리 맡기기 ── 업무마다 결과 문서 담당과 문서 형식(txt·docx·html)을 고른다.
const markdown = [
  '# 강연 정리', '', '요약 **핵심** 문장 <script>alert(1)</script>', '', '- 장소: 시민회관', '- 정원: 40명', '',
  '| 항목 | 금액 |', '|---|---|', '| 강사료 | 60만 원 |', '', '## 남은 결정', '1. 접수 방법',
].join('\n');
async function stored(f, fileId) {
  const file = f.sql.prepare('SELECT * FROM ieum_file WHERE file_id=?').get(fileId);
  return { file, bytes: Buffer.from(await (await f.env.BUCKET.get(file.object_key)).arrayBuffer()) };
}

test('정리 맡기기 · 배정하지 않은 비서도 결과가 모인 뒤에만 자료를 보고, 본문을 내면 A4 HTML이 최종 보고에 붙는다', async (t) => {
  const { f, tool, refused, create, row, docs } = await setup(t);
  const { id, deliverables } = await create(['muse', 'dots'], { report: { role: 'duet', format: 'html' } });
  assert.deepEqual(deliverables.map((d) => [d.kind, d.format, d.role, d.report]), [['doc', 'html', 'duet', true]]);
  const [doc] = await docs(id);

  await tool('muse', 'ieum_submit', { id, text: '뮤즈 문안' });
  await refused('duet', 'ieum_get', { id });
  assert.equal((await tool('duet', 'ieum_next')).job, null);
  assert.equal((await tool('duet', 'ieum_checkin')).deliverables, undefined);

  await tool('dots', 'ieum_submit', { id, text: '닷츠 검증' });
  const { job } = await tool('duet', 'ieum_next');
  assert.deepEqual([job.id, job.brief.action, job.source], [id, 'report', '12월 20일 14시 시민회관']);
  assert.deepEqual(job.brief.report_sources, { muse: '뮤즈 문안', dots: '닷츠 검증' });
  assert.match(job.brief.task, /근거/);
  assert.match(job.brief.deliverable_guide.report_text, new RegExp('"deliverable_id":' + doc.id + ',"text"'));
  assert.equal(job.brief.deliverable_guide.upload_mcp, undefined); // 웹 문서는 파일로 받지 않는다.
  assert.equal((await tool('duet', 'ieum_checkin')).suggested_next.id, id);
  assert.deepEqual(f.sql.prepare('SELECT role,ref FROM ieum_attention WHERE owner=? AND done IS NULL').all(owner).map((e) => ({ ...e })), [{ role: 'duet', ref: doc.id }]);
  // 정리 담당은 업무 결과를 낼 수 없고, 정리와 상관없는 비서는 계속 볼 수 없다.
  await refused('duet', 'ieum_submit', { id, text: '끼어들기' });
  assert.match(await refused('pickle', 'ieum_finalize', { id, text: '이른 보고' }), /듀엣의 결과보고 문서를 기다리세요/);

  await tool('duet', 'ieum_files', { op: 'submit', id, deliverable_id: doc.id, text: markdown });
  const [done] = await docs(id);
  assert.equal(done.status, 'submitted');
  // 이미 낸 문서를 다시 하라고 추천하지 않는다.
  assert.equal((await tool('duet', 'ieum_checkin')).suggested_next, null);
  assert.equal((await tool('duet', 'ieum_next')).job, null);
  assert.equal((await tool('duet', 'ieum_list', { details: true })).next_id, null);
  const { file, bytes } = await stored(f, done.file_id);
  const html = bytes.toString('utf8');
  assert.match(file.name, /\.html$/);
  assert.match(file.mime, /^text\/plain/); // 협업실 안에서는 실행하지 않는다.
  assert.match(html, /@page\s*\{\s*size:\s*A4/);
  assert.match(html, /contenteditable="true"/);
  assert.match(html, /<strong>핵심<\/strong>/);
  assert.match(html, /<li>장소: 시민회관<\/li>/);
  assert.match(html, /<td>60만 원<\/td>/);
  assert.match(html, /<h2>남은 결정<\/h2>/);
  assert.match(html, /&lt;script&gt;alert\(1\)/);
  assert.doesNotMatch(html, /<script>alert/);

  assert.match((await tool('pickle', 'ieum_next')).job.brief.task, /다시 쓰지/);
  await tool('pickle', 'ieum_finalize', { id, text: '요약과 남은 결정' });
  assert.equal(row(id).final_file, done.file_id);
});

test('정리 맡기기 · 본문을 내면 고른 형식(txt·docx)의 파일이 된다', async (t) => {
  const { f, tool, create, docs } = await setup(t);
  for (const format of ['txt', 'docx']) {
    const { id } = await create(['muse'], { report: { role: 'duet', format } });
    await tool('muse', 'ieum_submit', { id, text: '뮤즈 문안' });
    await tool('duet', 'ieum_files', { op: 'submit', id, deliverable_id: (await docs(id))[0].id, text: markdown });
    const { file, bytes } = await stored(f, (await docs(id))[0].file_id);
    assert.ok(file.name.endsWith('.' + format));
    const text = bytes.toString('utf8');
    if (format === 'txt') {
      assert.match(text, /요약 핵심 문장 <script>alert\(1\)<\/script>/);
      assert.match(text, /■ 남은 결정/);
    } else {
      assert.equal(bytes.readUInt32LE(0), 0x04034b50);
      for (const part of ['word/document.xml', '<w:tbl>', '60만 원', '남은 결정']) assert.ok(text.includes(part), part);
      assert.doesNotMatch(text, /\*\*핵심|\|---/);
    }
  }
});

test('정리 맡기기 · 파일로 낼 때는 형식을 확인하고, 웹 문서(html)는 본문으로만 받는다', async (t) => {
  const { f, tool, refused, upload, create, docs } = await setup(t);
  const { id } = await create(['muse'], { report: { role: 'duet', format: 'html' } });
  await tool('muse', 'ieum_submit', { id, text: '문안' });
  const [doc] = await docs(id);
  assert.equal((await upload('duet', doc.id)).status, 400);
  assert.match(await refused('duet', 'ieum_files', { op: 'submit', id, deliverable_id: doc.id, text: '<!DOCTYPE html><html><body>x</body></html>' }), /본문/);
  assert.match(await refused('duet', 'ieum_files', { op: 'write', id, name: '정리.html', kind: 'result', deliverable_id: doc.id, text: '<script>1</script>' }), /본문/);
  assert.equal((await docs(id))[0].status, 'requested');
  // 결과보고 문서가 아닌 결과물에는 본문을 받지 않는다.
  const other = await create(['muse'], { deliverables: [{ kind: 'doc', role: 'muse' }] });
  await refused('muse', 'ieum_files', { op: 'submit', id: other.id, deliverable_id: (await docs(other.id))[0].id, text: '본문' });
  assert.equal(f.sql.prepare('SELECT count(*) n FROM ieum_file').get().n, 0);
});

test('정리 맡기기 · 피클에게 맡기면 기다리지 않고, 최종 보고 글이 고른 형식의 파일이 된다', async (t) => {
  const { f, tool, create, row, docs } = await setup(t);
  const { id } = await create(['duet'], { report: { role: 'pickle', format: 'html' } });
  await tool('duet', 'ieum_submit', { id, text: '듀엣 결과' });
  assert.equal((await tool('pickle', 'ieum_checkin')).deliverables, undefined);
  assert.equal((await tool('pickle', 'ieum_next')).job.brief.action, 'finalize');
  await tool('pickle', 'ieum_finalize', { id, text: '## 결론\n장소 확정' });
  const [doc] = await docs(id);
  assert.deepEqual([doc.status, row(id).final_file], ['submitted', doc.file_id]);
  assert.match((await stored(f, doc.file_id)).bytes.toString('utf8'), /<h2>결론<\/h2>/);
  // 같은 보고를 다시 보내도 파일은 하나다.
  await tool('pickle', 'ieum_finalize', { id, text: '## 결론\n장소 확정' });
  assert.equal(f.sql.prepare('SELECT count(*) n FROM ieum_file').get().n, 1);
});

test('정리 맡기기 · 고른 비서가 연결되지 않았거나 꺼져 있으면 말없이 바꾸지 않고 등록을 거절한다', async (t) => {
  const { f, create } = await setup(t, ['muse', 'dots']);
  const body = (report) => ({ request_id: crypto.randomUUID(), title: '정리', source: '원문', roles: ['muse'], report });
  assert.match(await f.denied('/api/jobs', body({ role: 'duet', format: 'docx' }), undefined, 409), /듀엣.*연결/);
  assert.match(await f.denied('/api/pickleplan', { action: 'create', ...body({ role: 'duet' }) }, undefined, 409), /듀엣.*연결/);
  await f.denied('/api/jobs', body({ role: 'muse', format: 'pdf' }), undefined, 400);
  await f.denied('/api/jobs', body({ role: 'owner' }), undefined, 400);
  await f.api('/api/roleswitch', { action: 'set', role: 'dots', enabled: false });
  assert.match(await f.denied('/api/jobs', body({ role: 'dots' }), undefined, 409), /꺼져/);
  // 자동 추천은 배정한 비서 안에서만 고르고, 고를 비서가 없으면 피클이 정리한다. 형식은 지킨다.
  const auto = async (roles) => (await create(roles, { report: { role: 'agent', format: 'txt' } })).deliverables.map((d) => [d.role, d.format]);
  assert.deepEqual(await auto(['muse']), [['muse', 'txt']]);
  assert.deepEqual(await auto(['duet']), [['pickle', 'txt']]);
});

test('정리 맡기기 · 순차 협업에서 결과를 반려하면 배정하지 않은 정리 담당은 다시 볼 수 없다', async (t) => {
  const { f, tool, refused, create, row } = await setup(t);
  const { id } = await create(['muse', 'dots'], { workflow: 'sequential', dispatch: undefined, report: { role: 'duet', format: 'txt' } });
  const version = () => JSON.parse(row(id).flow).version;
  await tool('muse', 'ieum_submit', { id, version: version(), text: '문안', handoff: '문안' });
  await refused('duet', 'ieum_get', { id });
  await tool('dots', 'ieum_submit', { id, version: version(), text: '검증' });
  assert.equal((await tool('duet', 'ieum_get', { id })).job?.brief?.action ?? (await tool('duet', 'ieum_get', { id })).brief.action, 'report');
  await f.api('/api/flow', { id, version: version(), action: 'return', target: 'dots', reason: '근거 보완' });
  await refused('duet', 'ieum_get', { id });
});

test('정리 맡기기 · 피클 배정에서도 사용자가 정한 정리 담당과 형식을 지킨다', async (t) => {
  const { f, tool, refused, docs } = await setup(t);
  const { plan } = await f.api('/api/pickleplan', { action: 'create', request_id: crypto.randomUUID(), title: '강연', source: '원문',
    roles: ['muse', 'dots'], report: { role: 'duet', format: 'html' } });
  assert.deepEqual(plan.report, { role: 'duet', format: 'html' });
  assert.match(plan.rules.join('\n'), /결과 문서.*듀엣/);
  const args = { plan_id: plan.id, request_id: plan.request_id, title: plan.title, source: plan.source, roles: ['muse'] };
  assert.match(await refused('pickle', 'ieum_create', { ...args, report: { role: 'pickle' } }), /결과 문서 담당/);
  const { id } = await tool('pickle', 'ieum_create', args);
  assert.deepEqual((await docs(id)).map((d) => [d.role, d.format, d.report]), [['duet', 'html', true]]);
});

test('정리 맡기기 · 기한이 지나 문서 없이 보고하면 표시하고, 수정 요청은 같은 담당과 형식을 잇는다', async (t) => {
  const { f, tool, create, docs, tick } = await setup(t);
  const { id } = await create(['muse'], { report: { role: 'duet', format: 'html' } });
  await tool('muse', 'ieum_submit', { id, text: '문안' });
  assert.equal((await docs(id))[0].missed, undefined);
  tick(2 * 3600 + 1);
  await tool('pickle', 'ieum_finalize', { id, text: '문서 없는 보고' });
  const job = (await f.api('/api/state')).jobs.find((j) => j.id === id);
  assert.deepEqual([job.deliverables[0].missed, job.deliverables_waiting], [true, 0]);
  const next = await f.api('/api/review', { id, action: 'followup', roles: ['muse'], feedback: '보완' });
  assert.deepEqual((await docs(next.followup_id)).map((d) => [d.role, d.format]), [['duet', 'html']]);
});

test('정리 맡기기 · 정리 담당은 담당이 결과로 낸 파일을 결과가 모인 뒤에 읽고, 꺼지면 피클이 이어받는다', async (t) => {
  const { f, tool, refused, create, docs } = await setup(t);
  const { id } = await create(['muse', 'dots'], { report: { role: 'duet', format: 'txt' } });
  const { file } = await tool('muse', 'ieum_files', { op: 'write', id, name: '문안.txt', kind: 'result', text: '뮤즈 파일 본문', reviewed: true });
  await tool('muse', 'ieum_files', { op: 'submit', id, file_id: file.file_id, reviewed: true });
  await refused('duet', 'ieum_files', { op: 'text', file_id: file.file_id });
  await tool('dots', 'ieum_submit', { id, text: '검증' });
  assert.deepEqual((await tool('duet', 'ieum_files', { op: 'list', id })).files.map((x) => x.file_id), [file.file_id]);
  assert.match(JSON.stringify(await tool('duet', 'ieum_files', { op: 'text', file_id: file.file_id })), /뮤즈 파일 본문/);

  await f.api('/api/roleswitch', { action: 'set', role: 'duet', enabled: false });
  assert.deepEqual((await docs(id)).map((d) => [d.role, d.format]), [['pickle', 'txt']]);
  await tool('pickle', 'ieum_finalize', { id, text: '피클 정리' });
  assert.equal((await docs(id))[0].status, 'submitted');
});

test('정리 맡기기 · 배정을 맡긴 뒤 정리 담당을 끄면 피클이 정리한다', async (t) => {
  const { f, tool, docs } = await setup(t);
  const { plan } = await f.api('/api/pickleplan', { action: 'create', request_id: crypto.randomUUID(), title: '강연', source: '원문',
    roles: ['muse'], report: { role: 'duet', format: 'html' } });
  await f.api('/api/roleswitch', { action: 'set', role: 'duet', enabled: false });
  const { id } = await tool('pickle', 'ieum_create', { plan_id: plan.id, request_id: plan.request_id, title: plan.title, source: plan.source, roles: ['muse'] });
  assert.deepEqual((await docs(id)).map((d) => [d.role, d.format]), [['pickle', 'html']]);
});

test('정리 맡기기 · 같은 요청 번호로 다른 담당이나 형식을 보내면 거절하고, 같은 선택이면 그대로 돌려준다', async (t) => {
  const { f } = await setup(t);
  const report = { role: 'duet', format: 'html' };
  const base = { title: '강연', source: '원문', roles: ['muse'], request_id: 'same-job' };
  const plan = { ...base, action: 'create', request_id: 'same-plan' };
  const made = await f.api('/api/jobs', { ...base, report });
  assert.equal((await f.api('/api/jobs', { ...base, report })).id, made.id);
  const asked = await f.api('/api/pickleplan', { ...plan, report });
  assert.equal((await f.api('/api/pickleplan', { ...plan, report })).plan.id, asked.plan.id);
  for (const other of [{ role: 'dots', format: 'html' }, { role: 'duet', format: 'docx' }]) {
    await f.denied('/api/jobs', { ...base, report: other }, undefined, 409);
    await f.denied('/api/pickleplan', { ...plan, report: other }, undefined, 409);
  }
});
