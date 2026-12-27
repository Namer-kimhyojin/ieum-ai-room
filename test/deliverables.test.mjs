// 파일 제작 의뢰(결과물): 담당 고르기, 검증, 상태 전환, 권한, 직접 업로드, MCP·REST 접수·제출, 피클 배정.
import test from 'node:test';
import assert from 'node:assert/strict';
import { account, fixture, moved, origin, overlap, owner, pickleMakes, worker } from './project-fixture.mjs';

const png = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(32, 7)]);
const m4a = Buffer.concat([Buffer.from('00000018', 'hex'), Buffer.from('ftypM4A '), Buffer.alloc(32, 1)]);
const mp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64, 2)]);

async function setup(t) {
  const f = fixture(t);
  pickleMakes(f.sql, owner);
  const keys = {};
  for (const role of ['duet', 'dots']) keys[role] = (await f.api('/api/key', { role })).key;
  const bearer = (role) => ({ Authorization: 'Bearer ' + keys[role] });
  const files = (role) => f.client(role, '/bridge', 'ieum_files', bearer(role));
  // 바이너리 본문 직접 올리기. credentials가 없으면 같은 출처의 소유자 로그인.
  const upload = (query, body, credentials = { Origin: origin, ...account(owner) }) =>
    worker.fetch(new Request(origin + '/api/v1/files/upload?' + new URLSearchParams(query), { method: 'POST', headers: credentials, body }), f.env);
  const rest = async (role, name, data) => {
    const response = await worker.fetch(new Request(origin + '/api/v2/tools/' + name, {
      method: 'POST', headers: { ...bearer(role), 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    }), f.env);
    return { status: response.status, body: await response.json() };
  };
  return { f, keys, bearer, files, upload, rest };
}
const job = (changes = {}) => ({
  request_id: crypto.randomUUID(),
  title: '시민 강연 홍보',
  source: '12월 20일 14시 시민회관 2층, 정원 40명',
  roles: ['duet', 'dots'],
  deliverables: [
    { kind: 'image', options: { ratio: '3:4', text: '시민 강연', purpose: '포스터' } },
    { kind: 'audio', format: 'm4a', options: { minutes: 10, hosts: 2 } },
  ],
  ...changes,
});

test('결과물 · 업무 등록 시 역량표로 담당을 정하고 요청을 검증한다', async (t) => {
  const { f } = await setup(t);
  const data = job();
  const created = await f.api('/api/jobs', data);
  // 이미지 1순위 닷츠, 음성 1순위 듀엣(둘 다 연결됨)
  assert.deepEqual(created.deliverables.map((d) => [d.kind, d.format, d.role, d.fallback]), [
    ['image', 'png', 'dots', false],
    ['audio', 'm4a', 'duet', false],
  ]);
  // 같은 요청 번호 재시도는 같은 업무, 결과물이 다르면 거절
  assert.equal((await f.api('/api/jobs', data)).id, created.id);
  await f.denied('/api/jobs', { ...data, deliverables: [{ kind: 'image' }] }, undefined, 409);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_deliverable').get().n, 2);
  // 검증: 최대 5개, 종류·형식·옵션, 담당은 업무 담당 또는 피클
  const bad = async (deliverables, status, pattern) =>
    assert.match(await f.denied('/api/jobs', job({ deliverables }), undefined, status), pattern);
  await bad(Array.from({ length: 6 }, () => ({ kind: 'doc' })), 400, /5개까지/);
  await bad([{ kind: 'hologram' }], 400, /모르는 결과물 종류/);
  await bad([{ kind: 'audio', format: 'png' }], 400, /mp3·m4a·wav 형식만/);
  await bad([{ kind: 'image', options: { ratio: '2:1' } }], 400, /비율 값을 확인/);
  await bad([{ kind: 'image', role: 'muse' }], 409, /업무의 담당이나 피클/);
  // 사용자가 정한 담당은 그대로, 못 만드는 종류면 대체 결과
  const fixed = await f.api('/api/jobs', job({ deliverables: [{ kind: 'image', role: 'duet' }] }));
  assert.deepEqual([fixed.deliverables[0].role, fixed.deliverables[0].fallback], ['duet', true]);
  // 결과물이 없는 업무는 응답에 deliverables가 없다(기존 형식 유지)
  const plain = await f.api('/api/jobs', job({ deliverables: undefined }));
  assert.equal(plain.deliverables, undefined);
  const state = await f.api('/api/state');
  assert.equal(state.jobs.find((j) => j.id === plain.id).deliverables, undefined);
  const listed = state.jobs.find((j) => j.id === created.id);
  assert.equal(listed.deliverables.length, 2);
  assert.equal(listed.deliverables_waiting, 2);
  assert.match(listed.deliverables[0].request, /^이미지·포스터 · png · 비율 3:4/);
});

test('결과물 · 접수·직접 업로드·대체 결과·수정 요청·확인 흐름과 권한', async (t) => {
  const { f, keys, bearer, files, upload, rest } = await setup(t);
  const { id } = await f.api('/api/jobs', job());
  const list = (await f.api('/api/deliverables', { action: 'list', id })).deliverables;
  const [image, audio] = list;
  assert.deepEqual(list.map((d) => [d.role, d.status, d.status_label]), [['dots', 'requested', '요청됨'], ['duet', 'requested', '요청됨']]);

  // 담당 brief: 자기 결과물·접수·업로드 방법
  const dotsBrowser = await f.browser('dots');
  const dotsJob = (await f.api('/role-api/state', undefined, dotsBrowser)).jobs.find((j) => j.id === id);
  assert.deepEqual(dotsJob.brief.deliverables.map((d) => d.id), [image.id]);
  assert.match(dotsJob.brief.deliverable_guide.upload, new RegExp('/api/v1/files/upload\\?deliverable=' + image.id + '&name=result\\.png'));
  assert.match(dotsJob.brief.deliverable_guide.accept, /"op":"accept"/);
  assert.equal(dotsJob.brief.deliverable_guide.search, undefined);
  assert.match(dotsJob.brief.task, /결과물 이미지·포스터\(png\)/);
  assert.deepEqual(dotsJob.deliverables.map((d) => d.id), [image.id]);
  // 통합 조회는 처리할 결과물을 알린다
  const check = await f.api('/role-api/automation', { action: 'check' }, dotsBrowser);
  assert.deepEqual(check.deliverables.map((d) => [d.id, d.status]), [[image.id, 'requested']]);

  // MCP 접수(ieum_files accept). 남의 결과물·소유자 확인은 거절
  const dots = files('dots');
  const accepted = await dots({ op: 'accept', id, deliverable_id: image.id, eta_minutes: 60 });
  assert.equal(accepted.deliverable.status, 'accepted');
  assert.ok(accepted.deliverable.eta > Date.now() / 1000);
  await dots({ op: 'accept', id, deliverable_id: audio.id }, true);
  await dots({ op: 'accept', id, deliverable_id: image.id, file_id: 1 }, true);
  await f.denied('/role-api/deliverables', { action: 'confirm', deliverable_id: image.id }, dotsBrowser, 403);
  await f.denied('/api/deliverables', { action: 'accept', deliverable_id: image.id }, undefined, 403);

  // 직접 업로드: 쿼리 키 금지, 인증, 형식·크기·다른 업무·남의 결과물 검사
  const q = { deliverable: image.id, name: 'poster.png' };
  const as = bearer('dots');
  assert.equal((await upload({ ...q, key: keys.dots }, png, as)).status, 400);
  assert.equal((await upload(q, png, { Authorization: 'Bearer ieum_' + '0'.repeat(80) })).status, 401);
  assert.equal((await upload(q, png, {})).status, 403);
  assert.equal((await upload({ ...q, name: 'poster.jpg' }, png, as)).status, 400);
  assert.equal((await upload(q, Buffer.from('not an image'), as)).status, 415);
  assert.equal((await upload(q, Buffer.alloc(0), as)).status, 400);
  assert.equal((await upload({ ...q, id: id + 1 }, png, as)).status, 409);
  assert.equal((await upload({ deliverable: audio.id, name: 'a.m4a' }, m4a, as)).status, 404);
  const big = await upload(q, Buffer.alloc(8 * 1024 * 1024 + 1, 0x89), as);
  assert.equal(big.status, 413);
  assert.match((await big.json()).error, /8MiB/);
  const sent = await upload(q, png, as);
  const body = await sent.json();
  assert.equal(sent.status, 200, body.error);
  assert.deepEqual([body.deliverable.status, body.deliverable.uploaded_by, body.file.kind, body.file.author], ['submitted', 'dots', 'result', 'dots']);
  assert.deepEqual(JSON.parse(f.sql.prepare('SELECT roles FROM ieum_file WHERE file_id=?').get(body.file.file_id).roles).sort(), ['dots', 'pickle']);
  // 제출 뒤에는 다시 올릴 수 없다(수정 요청을 기다림)
  assert.equal((await upload(q, png, as)).status, 409);

  // REST v2 대체 결과(이유 필수)
  const missing = await rest('duet', 'ieum_files', { op: 'submit', id, deliverable_id: audio.id, fallback_text: '대본' });
  assert.equal(missing.status, 400);
  assert.match(missing.body.error, /이유\(reason\)/);
  const fallback = await rest('duet', 'ieum_files', {
    op: 'submit', id, deliverable_id: audio.id, fallback_text: '진행자 A: 안녕하세요…', reason: '음성 생성 시간 초과',
  });
  assert.equal(fallback.status, 200, fallback.body.error);
  assert.deepEqual([fallback.body.result.deliverable.status, fallback.body.result.deliverable.fallback], ['submitted', true]);

  // 소유자 수정 요청 → 다시 접수 → MCP 청크 업로드(m4a) → 제출
  const revised = await f.api('/api/deliverables', { action: 'revise', deliverable_id: audio.id, reason: '실제 음성 파일로 받아 주세요' });
  assert.deepEqual([revised.deliverable.status, revised.deliverable.revision, revised.deliverable.note], ['revision', 1, '실제 음성 파일로 받아 주세요']);
  const duet = files('duet');
  await duet({ op: 'accept', id, deliverable_id: audio.id, eta_minutes: 30 });
  await duet({ op: 'begin', id, deliverable_id: audio.id, name: 'podcast.mp3', size: mp3.length, kind: 'result', roles: [] }, true);
  const { upload_id } = await duet({ op: 'begin', id, deliverable_id: audio.id, name: 'podcast.m4a', size: m4a.length, kind: 'result', roles: [] });
  await duet({ op: 'chunk', upload_id, index: 0, data: m4a.toString('base64') });
  const { file } = await duet({ op: 'finish', upload_id });
  assert.equal(file.mime, 'audio/mp4');
  const submitted = await duet({ op: 'submit', id, deliverable_id: audio.id, file_id: file.file_id });
  assert.deepEqual([submitted.deliverable.status, submitted.deliverable.file_id, submitted.deliverable.fallback], ['submitted', file.file_id, false]);
  // 같은 제출 재전송은 성공, 다른 파일은 거절
  await duet({ op: 'submit', id, deliverable_id: audio.id, file_id: file.file_id });
  await duet({ op: 'submit', id, deliverable_id: audio.id, file_id: body.file.file_id }, true);

  // 소유자 확인
  const done = await f.api('/api/deliverables', { action: 'confirm', deliverable_id: audio.id });
  assert.equal(done.deliverable.status, 'confirmed');
  await f.api('/api/deliverables', { action: 'confirm', deliverable_id: image.id });
  const after = await f.api('/api/deliverables', { action: 'list', id });
  assert.equal(after.waiting, 0);
  assert.equal(typeof after.capabilities.stale, 'boolean');
  await f.denied('/api/deliverables', { action: 'revise', deliverable_id: 999999 }, undefined, 404);
  await f.denied('/api/deliverables', { action: 'list', extra: 1 }, undefined, 400);
});

test('결과물 · 대신 올리기(소유자 업로드·자료실 파일 연결)와 속도 제한', async (t) => {
  const { f, bearer, upload } = await setup(t);
  const { id } = await f.api('/api/jobs', job({ deliverables: [{ kind: 'image' }, { kind: 'image', format: 'jpg' }] }));
  const [first, second] = (await f.api('/api/deliverables', { action: 'list', id })).deliverables;
  // 같은 출처 소유자 직접 업로드 → '사용자가 대신 올림'
  const sent = await upload({ deliverable: first.id, name: '포스터.png' }, png);
  const body = await sent.json();
  assert.equal(sent.status, 200, body.error);
  assert.deepEqual([body.deliverable.uploaded_by, body.deliverable.by_owner, body.deliverable.note], ['owner', true, '사용자가 대신 올림']);
  // 다른 출처는 거절
  assert.equal((await upload({ deliverable: first.id, name: 'a.png' }, png, { Origin: 'https://evil.example', ...account(owner) })).status, 403);
  // 자료실에 올린 파일을 대신 올리기(proxy). 형식이 다르면 거절
  const jpg = Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), Buffer.alloc(32, 3)]);
  const owned = (name, bytes) => f.api('/api/files', { op: 'begin', id, name, size: bytes.length, kind: 'source', roles: [] })
    .then(async ({ upload_id }) => {
      await f.api('/api/files', { op: 'chunk', upload_id, index: 0, data: bytes.toString('base64') });
      return (await f.api('/api/files', { op: 'finish', upload_id })).file;
    });
  const wrong = await owned('a.png', png);
  await f.denied('/api/deliverables', { action: 'proxy', deliverable_id: second.id, file_id: wrong.file_id }, undefined, 400);
  const right = await owned('b.jpg', jpg);
  const proxied = await f.api('/api/deliverables', { action: 'proxy', deliverable_id: second.id, file_id: right.file_id });
  assert.deepEqual([proxied.deliverable.status, proxied.deliverable.uploaded_by], ['submitted', 'owner']);
  assert.ok(JSON.parse(f.sql.prepare('SELECT roles FROM ieum_file WHERE file_id=?').get(right.file_id).roles).includes('dots'));
  // 역할 키 업로드 속도 제한: 10분에 10건
  const as = bearer('dots');
  let last;
  for (let i = 0; i < 11; i++) last = await upload({ deliverable: 'x' }, png, as);
  assert.equal(last.status, 429);
  assert.match((await last.json()).error, /10분 뒤/);
});

test('결과물 · 피클 배정: 역량표·요청문 틀, 미연결 대체, 사용자가 정한 결과물 고정', async (t) => {
  const f = fixture(t);
  const pickle = await f.browser('pickle');
  // 결과물을 고르지 않은 요청: 제목·원문 단서로 제안
  await f.api('/api/pickleplan', { action: 'create', request_id: crypto.randomUUID(), title: '강연 홍보 포스터 이미지', source: '12월 20일 14시', roles: ['muse', 'dots'] });
  // 사용자가 정한 결과물(비율 고정)
  const fixedPlan = (await f.api('/api/pickleplan', {
    action: 'create', request_id: crypto.randomUUID(), title: '강연 홍보', source: '12월 20일 14시',
    roles: ['muse', 'dots'], deliverables: [{ kind: 'image', options: { ratio: '3:4' } }],
  })).plan;
  await f.denied('/api/pickleplan', { action: 'create', request_id: crypto.randomUUID(), title: 'x', source: 'y', roles: ['dots'], deliverables: [{ kind: 'video', role: 'muse' }] }, undefined, 400);
  const listed = await f.api('/role-api/pickleplan', { action: 'list' }, pickle);
  assert.ok(listed.capabilities.kinds.image.rank.length);
  const [hinted, fixed] = [...listed.plans].sort((a, b) => a.id - b.id);
  assert.deepEqual(hinted.suggested_deliverables.map((d) => d.kind), ['image']);
  assert.equal(hinted.deliverables.length, 0);
  // 닷츠는 연결 전, 피클은 로그인 중 → 이미지 2순위 피클
  assert.deepEqual([fixed.deliverables[0].suggested_role, fixed.deliverables[0].locked], ['pickle', true]);
  assert.match(fixed.deliverables[0].reason, /닷츠 미연결/);
  assert.match(fixed.request_template, /\[못 할 때 대체\]/);
  assert.match(fixed.rules.join(' '), /듀엣: 계획·장문·대본·음성, 뮤즈: 문안·게시, 닷츠: 사실 검증·조사·이미지/);
  assert.match(fixed.rules.join(' '), /결과물은 사용자가 정했습니다/);

  const base = { plan_id: fixed.id, request_id: fixed.request_id, title: fixed.title, source: fixed.source, roles: ['muse', 'dots'] };
  await f.denied('/role-api/jobs', { ...base, deliverables: [{ kind: 'image', options: { ratio: '1:1' } }] }, pickle, 409);
  await f.denied('/role-api/jobs', { ...base, deliverables: [{ kind: 'image', format: 'jpg' }] }, pickle, 409);
  await f.denied('/role-api/jobs', { ...base, deliverables: [] }, pickle, 409);
  // 사용자가 결과물 담당을 정했으면(담당 고정 없이) 그 담당을 roles에서 빼면 안내와 함께 거절
  const pinned = (await f.api('/api/pickleplan', {
    action: 'create', request_id: crypto.randomUUID(), title: '강연 포스터', source: '12월 20일',
    roles: ['duet', 'dots'], deliverables: [{ kind: 'image', role: 'dots' }],
  })).plan;
  const pinnedView = (await f.api('/role-api/pickleplan', { action: 'list' }, pickle)).plans.find((p) => p.id === pinned.id);
  assert.match(pinnedView.rules.join(' '), /결과물 담당\(dots\)은 roles에 꼭 넣으세요/);
  assert.match(await f.denied('/role-api/jobs', { plan_id: pinned.id, request_id: pinned.request_id, title: pinned.title,
    source: pinned.source, roles: ['duet'] }, pickle, 409), /이미지·포스터 담당을 닷츠\(으\)로 정했습니다\. roles에 dots/);
  const created = await f.api('/role-api/jobs', { ...base, deliverables: [{ kind: 'image', options: { text: '시민 강연' } }] }, pickle);
  assert.deepEqual(created.deliverables.map((d) => [d.kind, d.role]), [['image', 'pickle']]);
  const saved = (await f.api('/api/deliverables', { action: 'list', id: created.id })).deliverables[0];
  assert.deepEqual(saved.options, { text: '시민 강연', ratio: '3:4' });
  // 피클 brief: 취합 기준
  const pickleJob = (await f.api('/role-api/state', undefined, pickle)).jobs.find((j) => j.id === created.id);
  assert.match(pickleJob.brief.deliverable_guide.report, /받은 파일.*대체.*사용자가 할 일/);
  // 조사 결과물이 있는 업무만 검색 허용 안내
  // 닷츠가 연결되면 1순위 닷츠가 조사를 맡는다
  const dotsBrowser = await f.browser('dots');
  const research = await f.api('/api/jobs', job({ roles: ['dots'], deliverables: [{ kind: 'research', options: { sources: 5 } }] }));
  assert.equal(research.deliverables[0].role, 'dots');
  const dotsJob = (await f.api('/role-api/state', undefined, dotsBrowser)).jobs.find((j) => j.id === research.id);
  assert.match(dotsJob.brief.deliverable_guide.search, /출처 URL과 확인일/);
});

test('결과물 · 피클은 관리자라, 업무의 다른 비서가 연결돼 있으면 결과물을 맡지 않는다. 내가 정한 것은 그대로다', async (t) => {
  const f = fixture(t), pickle = await f.browser('pickle');
  await f.browser('muse');
  const make = (more) => f.api('/api/pickleplan', { action: 'create', request_id: crypto.randomUUID(), title: '강연 홍보', source: '12월 20일', roles: ['muse', 'dots'], ...more });
  // 그림 1순위 닷츠는 연결 전. 예전에는 2순위 피클에게 갔다
  const open = (await make({ deliverables: [{ kind: 'image' }] })).plan;
  assert.deepEqual([open.deliverables[0].suggested_role, open.deliverables[0].fallback], ['muse', true]);
  const create = (p, items) => f.api('/role-api/jobs', { plan_id: p.id, request_id: p.request_id, title: p.title, source: p.source, roles: ['muse', 'dots'], ...(items ? { deliverables: items } : {}) }, pickle);
  assert.equal((await create(open)).deliverables[0].role, 'muse');
  // 피클이 스스로를 적어도 이음이 다시 고른다
  const self = (await make({ deliverables: [{ kind: 'image' }] })).plan;
  assert.equal((await create(self, [{ kind: 'image', role: 'pickle' }])).deliverables[0].role, 'muse');
  assert.equal((await f.api('/role-api/jobs', { ...job({ roles: ['muse'], dispatch: undefined }), deliverables: [{ kind: 'image', role: 'pickle' }] }, pickle)).deliverables[0].role, 'muse');
  // 내가 피클로 정한 것은 그대로
  const mine = (await make({ deliverables: [{ kind: 'image', role: 'pickle' }] })).plan;
  assert.equal(mine.deliverables[0].suggested_role, 'pickle');
  assert.equal((await create(mine)).deliverables[0].role, 'pickle');
  assert.equal((await f.api('/api/jobs', job({ roles: ['muse'], deliverables: [{ kind: 'image', role: 'pickle' }] }))).deliverables[0].role, 'pickle');
});

// 검토 회귀: 한글 md 4KiB 초과 제출, 읽기 전용 브라우저, 예약 표기, 검색 허용 범위, 대신 올리기 순서, 매직 바이트.
test('결과물 · 검토 회귀(md 경계·읽기 전용 브라우저·대신 올림 표기·검색 범위·형식 검사)', async (t) => {
  const { f, files, upload, bearer } = await setup(t);
  const { id } = await f.api('/api/jobs', job({
    deliverables: [{ kind: 'research', role: 'dots' }, { kind: 'research', role: 'duet' }, { kind: 'slides', role: 'dots' },
      { kind: 'audio', format: 'mp3', role: 'duet' }, { kind: 'audio', format: 'm4a', role: 'duet' }],
  }));
  const [dotsResearch, duetResearch, slides, mp3Item, m4aItem] = (await f.api('/api/deliverables', { action: 'list', id })).deliverables;
  // 한글 md 6000바이트(4096 경계에서 글자가 잘림)도 제출된다
  const duet = files('duet');
  const { file } = await duet({ op: 'write', id, name: 'r.md', kind: 'result', roles: [], text: '가'.repeat(2000), deliverable_id: duetResearch.id });
  assert.ok(file.size > 4096);
  // 담당 사유로 소유자 표기를 흉내 낼 수 없다
  const fake = await duet({ op: 'submit', id, deliverable_id: duetResearch.id, file_id: file.file_id, reason: '사용자가 대신 올림' }, true);
  assert.equal(fake, undefined);
  const sent = await duet({ op: 'submit', id, deliverable_id: duetResearch.id, file_id: file.file_id });
  assert.equal(sent.deliverable.status, 'submitted');

  // 쓰기 브라우저는 접수 가능, 읽기 전용 브라우저(browser_write=0)는 거절
  const dotsBrowser = await f.browser('dots');
  const ok = await f.api('/role-api/deliverables', { action: 'accept', deliverable_id: dotsResearch.id }, dotsBrowser);
  assert.equal(ok.deliverable.status, 'accepted');
  f.sql.prepare("UPDATE ieum_link SET browser_write=0 WHERE role='dots'").run();
  assert.match(await f.denied('/role-api/deliverables', { action: 'submit', deliverable_id: dotsResearch.id, fallback_text: 'x', reason: '시간 부족' }, dotsBrowser, 403), /읽기 전용/);
  f.sql.prepare("UPDATE ieum_link SET browser_write=1 WHERE role='dots'").run();

  // 검색 허용은 조사를 맡은 역할에게만. 피클은 출처 확인만
  const pickle = await f.browser('pickle');
  const lead = (await f.api('/role-api/state', undefined, pickle)).jobs.find((j) => j.id === id);
  assert.match(lead.brief.deliverable_guide.search, /직접 검색하지 마세요/);
  const { id: other } = await f.api('/api/jobs', job({ deliverables: [{ kind: 'research', role: 'dots' }, { kind: 'image', role: 'duet' }] }));
  const duetBrowser = await f.browser('duet');
  const duetJob = (await f.api('/role-api/state', undefined, duetBrowser)).jobs.find((j) => j.id === other);
  assert.equal(duetJob.brief.deliverable_guide.search, undefined);
  assert.match(duetJob.brief.deliverable_guide.upload_mcp, /앱·OAuth/);

  // 형식 검사: 아무 ZIP을 pptx로, AAC(ADTS)를 mp3로, 영상 mp4를 m4a로 올리면 거절
  const as = bearer('dots');
  const zip = Buffer.concat([Buffer.from('504b0304', 'hex'), Buffer.alloc(64, 0)]);
  assert.equal((await upload({ deliverable: slides.id, name: 's.pptx' }, zip, as)).status, 415);
  const pptx = Buffer.concat([Buffer.from('504b0304', 'hex'), Buffer.from('[Content_Types].xml ppt/presentation.xml'), Buffer.alloc(16, 0)]);
  assert.equal((await upload({ deliverable: slides.id, name: 's.pptx' }, pptx, as)).status, 200);
  const duetKey = bearer('duet');
  const adts = Buffer.concat([Buffer.from('fff15080', 'hex'), Buffer.alloc(64, 0)]);
  assert.equal((await upload({ deliverable: mp3Item.id, name: 'a.mp3' }, adts, duetKey)).status, 415);
  const box = (type, body) => { const b = Buffer.alloc(8); b.writeUInt32BE(8 + body.length); b.write(type, 4); return Buffer.concat([b, body]); };
  const hdlr = (handler) => box('hdlr', Buffer.concat([Buffer.alloc(8), Buffer.from(handler), Buffer.alloc(12)]));
  const video = Buffer.concat([box('ftyp', Buffer.from('isom\0\0\0\0isom')), hdlr('vide'), hdlr('soun')]);
  assert.equal((await upload({ deliverable: m4aItem.id, name: 'v.m4a' }, video, duetKey)).status, 415);
  const heic = Buffer.concat([box('ftyp', Buffer.from('heic\0\0\0\0mif1')), Buffer.alloc(16)]);
  assert.equal((await upload({ deliverable: m4aItem.id, name: 'h.m4a' }, heic, duetKey)).status, 415);
  const sound = Buffer.concat([box('ftyp', Buffer.from('mp42\0\0\0\0isom')), hdlr('soun')]);
  assert.equal((await upload({ deliverable: m4aItem.id, name: 'p.m4a' }, sound, duetKey)).status, 200);
  // 실패한 직접 업로드는 자료실에 파일을 남기지 않는다(상태 검사에서 409)
  const count = () => f.sql.prepare("SELECT count(*) AS n FROM ieum_file WHERE kind='result'").get().n;
  const before = count();
  assert.equal((await upload({ deliverable: m4aItem.id, name: 'p.m4a' }, sound, duetKey)).status, 409);
  assert.equal(count(), before);

  // 확인된 결과물에 대신 올리기(proxy)가 거절되면 파일 공유도 바뀌지 않는다
  await f.api('/api/deliverables', { action: 'confirm', deliverable_id: duetResearch.id });
  const mine = await f.api('/api/files', { op: 'write', id, name: 'mine.md', kind: 'source', roles: [], text: '소유자 메모' });
  await f.denied('/api/deliverables', { action: 'proxy', deliverable_id: duetResearch.id, file_id: mine.file.file_id }, undefined, 409);
  assert.deepEqual(JSON.parse(f.sql.prepare('SELECT roles FROM ieum_file WHERE file_id=?').get(mine.file.file_id).roles), []);
});

test('결과물 · 연결 판정(닷츠 설정 점검·모두 끊기)과 수정 요청 업무·순차 단계 변경', async (t) => {
  const f = fixture(t);
  const make = async (roles = ['duet', 'dots']) =>
    (await f.api('/api/jobs', job({ roles, deliverables: [{ kind: 'image' }] }))).deliverables[0];
  // 듀엣만 연결(키). 닷츠·피클 미연결 → 연결된 듀엣이 대체 결과
  const { key } = await f.api('/api/key', { role: 'duet' });
  assert.deepEqual([(await make()).role, (await make()).fallback], ['duet', true]);
  // 소유자의 설정 점검(last_setup)만으로는 연결이 아니다
  const t0 = Math.floor(Date.now() / 1000);
  f.sql.prepare('INSERT INTO ieum_dots_activity(owner,last_setup) VALUES(?,?)').run(owner, t0);
  assert.equal((await make()).role, 'duet');
  // 최근 조회가 있으면 연결
  f.sql.prepare('UPDATE ieum_dots_activity SET last_read=? WHERE owner=?').run(t0, owner);
  assert.equal((await make()).role, 'dots');
  // 모두 끊기 이후에는 다시 쓰기 전까지 미연결
  f.sql.prepare("INSERT INTO ieum_security_log(owner,at,event) VALUES(?,?,'lockdown')").run(owner, t0 + 1);
  assert.equal((await make()).role, 'duet');
  // 오래된 활동(60일 넘음)은 연결이 아니다
  f.sql.prepare('DELETE FROM ieum_security_log').run();
  f.sql.prepare('UPDATE ieum_dots_activity SET last_read=? WHERE owner=?').run(t0 - 61 * 86400, owner);
  assert.equal((await make()).role, 'duet');

  // 수정 요청으로 새 업무가 이어지면 원래 업무의 결과물은 담당 대기열에서 빠진다
  const duet = f.client('duet', '/bridge', 'ieum_files', { Authorization: 'Bearer ' + key });
  const { id } = await f.api('/api/jobs', job({ roles: ['duet'], deliverables: [{ kind: 'script' }] }));
  const list = async () => (await f.api('/api/deliverables', { action: 'list', id })).deliverables;
  const [script] = await list();
  const duetBrowser = await f.browser('duet');
  const before = await f.api('/role-api/deliverables', { action: 'list' }, duetBrowser);
  assert.ok(before.deliverables.some((d) => d.id === script.id));
  f.sql.prepare("INSERT INTO ieum_job(owner,request_id,title,source,created_at,roles,parent_id) SELECT owner,'child-'||id,title,source,created_at,roles,id FROM ieum_job WHERE id=?").run(id);
  const after = await f.api('/role-api/deliverables', { action: 'list' }, duetBrowser);
  assert.ok(!after.deliverables.some((d) => d.id === script.id));
  const ownerView = await f.api('/api/deliverables', { action: 'list', id });
  assert.ok(ownerView.deliverables[0].job_followup_id > id);
  assert.equal(ownerView.waiting, 0);
  assert.equal((await f.api('/api/state')).jobs.find((j) => j.id === id).deliverables_waiting, 0);

  // 순차 업무: begin 뒤 단계(version)가 바뀌어도 결과물 파일 finish는 받는다
  const seq = await f.api('/api/jobs', job({ roles: ['duet', 'dots'], workflow: 'sequential', order: ['duet', 'dots'],
    deliverables: [{ kind: 'audio', format: 'mp3', role: 'duet' }] }));
  const [audio] = (await f.api('/api/deliverables', { action: 'list', id: seq.id })).deliverables;
  const { upload_id } = await duet({ op: 'begin', id: seq.id, deliverable_id: audio.id, name: 'p.mp3', size: mp3.length, kind: 'result', roles: [] });
  await duet({ op: 'chunk', upload_id, index: 0, data: mp3.toString('base64') });
  f.sql.prepare("UPDATE ieum_job SET flow=json_set(flow,'$.version',json_extract(flow,'$.version')+1) WHERE id=?").run(seq.id);
  const { file } = await duet({ op: 'finish', upload_id });
  assert.equal(file.name, 'p.mp3');
});

test('결과물 · 담당이 바뀌는 순간 옛 담당이 접수하거나 내도 새 담당의 상태는 그대로다', async (t) => {
  const { f, upload, bearer } = await setup(t);
  const dots = await f.browser('dots');
  const { id } = await f.api('/api/jobs', job({ deliverables: [{ kind: 'image', role: 'dots' }] }));
  const row = () => ({ ...f.sql.prepare('SELECT * FROM ieum_deliverable WHERE job_id=?').get(id) });
  const did = row().id;
  const hand = (role) => f.sql.prepare("UPDATE ieum_deliverable SET role=?,status='requested',eta=NULL,updated_at=7 WHERE id=?").run(role, did);
  const files = () => f.sql.prepare('SELECT count(*) AS n FROM ieum_file').get().n;
  hand('duet');
  const kept = row();
  for (const [label, send] of [
    ['접수', () => f.denied('/role-api/deliverables', { action: 'accept', deliverable_id: did, eta_minutes: 60 }, dots, 409)],
    ['대체 결과', () => f.denied('/role-api/deliverables', { action: 'submit', deliverable_id: did, fallback_text: '프롬프트', reason: '이미지 생성 기능 없음' }, dots, 409)],
    ['파일', async () => {
      const r = await upload({ deliverable: did, name: 'poster.png' }, png, bearer('dots'));
      assert.equal(r.status, 409);
      return (await r.json()).error;
    }],
  ]) {
    hand('dots');
    overlap(f.env.DB, /^UPDATE ieum_deliverable SET status=/, () => hand('duet'));
    assert.equal(await send(), moved, label);
    assert.deepEqual(row(), kept, label);
    assert.equal(files(), 0, '붙지 못한 파일은 남기지 않는다');
  }
  // 담당이 그대로면 지금처럼 접수하고 낸다.
  hand('dots');
  await f.api('/role-api/deliverables', { action: 'accept', deliverable_id: did, eta_minutes: 60 }, dots);
  assert.equal((await upload({ deliverable: did, name: 'poster.png' }, png, bearer('dots'))).status, 200);
  assert.deepEqual([row().status, row().role], ['submitted', 'dots']);
});
