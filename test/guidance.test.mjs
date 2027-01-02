import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { account, fixture, other, owner, sha } from './project-fixture.mjs';

const rows = (f, who = owner) =>
  f.sql.prepare('SELECT * FROM ieum_guidance WHERE owner=? ORDER BY role,via').all(who);
const browserState = (f, cookie) => f.api('/role-api/state', undefined, cookie);
const rpc = (method, params = {}) => ({ jsonrpc: '2.0', id: 1, method, params });
const setupSkill = async (f, role) =>
  (await f.client('owner', '/mcp', 'ieum_setup', account(owner))({ role })).skill;
async function bridge(f, role, who = owner) {
  const { key } = await f.api('/api/key', { role }, account(who));
  const headers = { Authorization: 'Bearer ' + key };
  return { headers, tool: (name) => f.client(role, '/bridge', name, headers) };
}
function current(payload, skill) {
  assert.deepEqual(payload.skill, skill);
  assert.equal(payload.skill.role, skill.role);
  assert.equal(payload.guidance.version, skill.version);
  assert.equal(payload.guidance.revision, skill.revision);
  assert.ok(payload.guidance.reminder);
}
function compact(payload, skill) {
  assert.equal(payload.skill, undefined);
  assert.deepEqual(payload.guidance, { version: skill.version, revision: skill.revision });
}

test('지침 · 계정·역할·경로별로 첫 호출과 변경 후 첫 호출에만 전체 지침을 보낸다', async (t) => {
  const f = fixture(t);
  const duet = await bridge(f, 'duet'),
    dots = await bridge(f, 'dots'),
    foreign = await bridge(f, 'duet', other);
  const roleSkill = await setupSkill(f, 'duet');
  const accountSkill = await setupSkill(f, 'dots');
  assert.deepEqual(rows(f), []);
  await duet.tool('ieum_read')({ action: 'get', id: 99999 }, true);
  await f.api('/bridge', rpc('tools/list'), duet.headers);
  assert.deepEqual(rows(f), []);
  const list = { action: 'list' };
  current(await duet.tool('ieum_read')(list), roleSkill);
  compact(await duet.tool('ieum_debate')(list), roleSkill);
  current(await dots.tool('ieum_read')(list), accountSkill);
  const accountRead = f.client('dots', '/mcp', 'ieum_read_dots', account(owner));
  current(await accountRead(list), accountSkill);
  compact(await accountRead(list), accountSkill);
  current(await foreign.tool('ieum_debate')(list), roleSkill);
  assert.deepEqual(
    rows(f).map((r) => [r.role, r.via]),
    [
      ['dots', 'account'],
      ['dots', 'mcp'],
      ['duet', 'mcp'],
    ],
  );
  assert.equal(rows(f, other).length, 1);
  f.sql
    .prepare("UPDATE ieum_guidance SET revision='stale',sent_at=1 WHERE owner=? AND role='duet'")
    .run(owner);
  current(await duet.tool('ieum_debate')(list), roleSkill);
  compact(await duet.tool('ieum_read')(list), roleSkill);
  compact(await foreign.tool('ieum_read')(list), roleSkill);
  const found = rows(f).find((r) => r.role === 'duet');
  assert.equal(found.revision, roleSkill.revision);
  assert.ok(found.sent_at > 1);
  assert.deepEqual(Object.keys(found).sort(), ['owner', 'revision', 'role', 'sent_at', 'via']);
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM ieum_checkin').get().n, 0);
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM ieum_monitor').get().n, 0);
});

test('지침 아끼기 · 할 일이 없는 확인에는 지침을 붙이지 않고, 지침이 바뀐 뒤 첫 확인과 할 일이 있는 확인에만 붙인다', async (t) => {
  const f = fixture(t), duet = await bridge(f, 'duet'), check = () => duet.tool('ieum_checkin')({});
  const first = await check();
  assert.ok(first.skill?.instructions, '이 경로로 처음 확인할 때는 지침을 받는다');
  const idle = await check();
  assert.equal(idle.skill, undefined, '할 일이 없고 지침도 그대로면 붙이지 않는다');
  assert.deepEqual(idle.guidance, { version: first.skill.version, revision: first.skill.revision });
  assert.equal(idle.ready, 0);
  assert.match(idle.guide, /할 일이 없습니다\. 이번 실행을 끝내세요/);
  const size = (x) => JSON.stringify(x).length;
  assert.ok(size(idle) < 2500, '빈 확인은 2,500자 안쪽이다: ' + size(idle));
  t.diagnostic('빈 확인 ' + size(idle) + '자 · 지침을 붙인 확인 ' + size(first) + '자');
  assert.ok(size(idle) * 8 < size(first), '지침을 붙인 확인의 8분의 1보다 작다');
  // 할 일이 생기면 지침을 다시 붙인다(새 대화로 시작한 비서도 규칙을 알고 일한다)
  const job = await f.api('/api/jobs', { request_id: 'idle-1', title: '안내문', source: '원문', roles: ['duet'] });
  await f.api('/api/dispatch', { id: job.id, confirm: true });
  const busy = await check();
  assert.ok(busy.ready >= 1);
  assert.equal(busy.skill.revision, first.skill.revision);
  assert.doesNotMatch(busy.guide, /할 일이 없습니다/);
});

test('지침 · 같은 채널의 동시 조회에는 한 응답에만 새 문서를 싣는다', async (t) => {
  const f = fixture(t);
  const { tool } = await bridge(f, 'pickle');
  const skill = await setupSkill(f, 'pickle');
  const list = { action: 'list' };
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) f.sql.prepare("UPDATE ieum_guidance SET revision='old' WHERE owner=?").run(owner);
    const out = await Promise.all([tool('ieum_read')(list), tool('ieum_debate')(list)]);
    assert.equal(out.filter((a) => a.skill).length, 1);
    current(
      out.find((a) => a.skill),
      skill,
    );
    compact(
      out.find((a) => !a.skill),
      skill,
    );
    assert.equal(rows(f).length, 1);
  }
});

test('지침 · 초기화와 브라우저의 실제 응답은 전송만 기록하고 예약 실행으로 보지 않는다', async (t) => {
  const f = fixture(t);
  const { headers, tool } = await bridge(f, 'duet');
  const skill = await setupSkill(f, 'duet');
  const delivered = async (who = owner) =>
    (await f.api('/api/live', { action: 'overview' }, account(who))).agents.find((a) => a.role === 'duet');
  const pending = {
    version: skill.version,
    revision: skill.revision,
    sent_at: null,
    channels: [],
    sent_revision: null,
    via: null,
  };
  assert.deepEqual((await delivered()).instructions, pending);
  const response = await f.api('/bridge', rpc('initialize', { protocolVersion: '2025-11-25' }), headers);
  assert.equal(response.result.instructions, skill.instructions);
  assert.equal(rows(f)[0].revision, skill.revision);
  const initialized = await delivered();
  assert.equal(initialized.checked, null);
  assert.deepEqual(initialized.instructions, {
    ...pending,
    sent_at: rows(f)[0].sent_at,
    channels: [{via:'mcp',revision:skill.revision,version:skill.version,sent_at:rows(f)[0].sent_at}],
    sent_revision: skill.revision,
    via: 'mcp',
  });
  assert.deepEqual((await delivered(other)).instructions, pending);
  compact(await tool('ieum_read')({ action: 'list' }), skill);
  const browser = await f.browser('duet');
  const seen = await browserState(f, browser);
  assert.deepEqual(seen.skill, skill);
  const pulse = (revision) => f.api('/role-api/live', { action: 'pulse', revision }, browser);
  assert.equal((await pulse(skill.revision)).skill, undefined);
  f.sql.prepare("UPDATE ieum_guidance SET revision='stale',sent_at=1 WHERE owner=?").run(owner);
  assert.equal((await delivered()).instructions.sent_revision, 'stale');
  assert.deepEqual((await pulse('stale')).skill, skill);
  const inbound = (await f.api('/role-api/live', { action: 'overview' }, browser)).agents;
  assert.deepEqual(
    inbound.map((a) => a.role),
    ['duet'],
  );
  assert.equal(inbound[0].instructions.sent_revision, skill.revision);
  assert.equal(inbound[0].instructions.via, 'browser');
  assert.equal((await delivered()).checked, null);
  assert.deepEqual(
    rows(f).map((r) => r.via),
    ['browser', 'mcp'],
  );
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM ieum_checkin').get().n, 0);
  const complete = await tool('ieum_skill')({});
  assert.deepEqual(complete, { role: 'duet', skill });
  assert.deepEqual((await tool('ieum_status')({})).skill, skill);
});

test('지침 · 듀엣 토론 묶음과 이미지 본문에 넣고 이미지 블록은 그대로 둔다', async (t) => {
  const f = fixture(t);
  const { headers, tool } = await bridge(f, 'duet');
  const skill = await setupSkill(f, 'duet');
  const admin = (a) => f.api('/api/debate', a);
  const { id } = await admin({
    action: 'create',
    request_id: crypto.randomUUID(),
    title: '자료 검토',
    goal: '회의 시간 결정',
    participants: ['pickle', 'duet'],
    consent: true,
  });
  const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const bytes = Buffer.from(data, 'base64');
  const { upload_id } = await admin({
    action: 'file_begin',
    id,
    name: '교실.png',
    size: bytes.length,
    sha256: sha(bytes),
    consent: true,
  });
  await admin({ action: 'file_chunk', id, upload_id, index: 0, data });
  const { file } = await admin({ action: 'file_finish', id, upload_id });
  const call = async (name, args) => {
    const { result } = await f.api('/bridge', rpc('tools/call', { name, arguments: args }), headers);
    assert.ok(!result.isError);
    assert.deepEqual(result.content.slice(1), [{ type: 'image', data, mimeType: 'image/png' }]);
    assert.ok(!result.content[0].text.includes(data));
    return JSON.parse(result.content[0].text);
  };
  const brief = await call('ieum_debate_brief', { id });
  current(brief, skill);
  assert.equal(brief.room.id, id);
  assert.equal(brief.speak_args.id, id);
  compact(await call('ieum_read', file.read_args), skill);
  f.sql.prepare("UPDATE ieum_guidance SET revision='old' WHERE owner=?").run(owner);
  const image = await call('ieum_debate', file.read_args);
  current(image, skill);
  assert.equal(image.file.file_id, file.file_id);
  compact(await tool('ieum_thread')({ scope: 'debate', id, action: 'list' }), skill);
  const last = await admin({ id, action: 'get' });
  assert.equal(last.version, brief.room.version);
  assert.deepEqual(last.messages, []);
});

test('지침 · 전달 기록 저장 실패에도 같은 댓글 요청을 두 번 등록하지 않는다', async (t) => {
  const f = fixture(t);
  const actors = await bridge(f, 'duet');
  const { id } = await f.api('/api/jobs', {
    roles: ['duet'],
    request_id: crypto.randomUUID(),
    title: '행사 계획',
    source: '가상 자료',
  });
  const input = {
    scope: 'job',
    id,
    action: 'post',
    request_id: crypto.randomUUID(),
    text: '준비 시간을 확인했습니다.',
  };
  const post = actors.tool('ieum_thread');
  const prepare = f.env.DB.prepare;
  f.env.DB.prepare = (sql) => {
    if (/INSERT INTO ieum_guidance/.test(sql)) throw new Error('simulated delivery marker outage');
    return prepare(sql);
  };
  const first = await post(input);
  assert.equal(first.saved, true);
  assert.equal(first.skill.role, 'duet');
  f.env.DB.prepare = prepare;
  const replay = await post(input);
  assert.equal(replay.comment_id, first.comment_id);
  assert.equal(replay.comments.length, 1);
  assert.equal(replay.skill.role, 'duet');
  assert.equal(rows(f).length, 1);
});

test('비서별 비서 지침과 새 요청 감지는 별개로 표시되며 설정 확인은 실행으로 집계하지 않는다', async t=>{
  const f=fixture(t);
  const status = f.client('owner','/mcp','ieum_setup',account(owner));
  await f.browser('pickle');
  for (const [role,method] of Object.entries({pickle:'rest_poll',muse:'rest_poll',duet:'claude_code_api_trigger',dots:'rest_poll'})) {
    const data = await status({role});
    assert.equal(data.access_status.browser,role==='pickle');
    assert.equal(data.execution_status.method,method);
    if (method==='rest_poll') assert.equal(data.execution_status.native_last_poll,null);
    if (role==='duet') assert.equal(data.execution_status.connected,false);
    if (role==='dots') assert.equal(data.execution_status.events.active,0);
    assert.ok(data.skill.updated_at>0);
    for (const scope of ['job','debate']) assert.ok(data.skill.instructions.includes(data.skill.automation[scope]));
    assert.ok(data.agents.recommended.includes('자동 업무와 참여 토론'));
    assert.deepEqual(data.live.guidance[role].channels,[]);
  }
  assert.deepEqual(rows(f),[]);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_checkin').get().n,0);
});

test('비서 지침 · 여섯 지침의 개정 때가 같고, 피클은 업무와 콘텐츠에서 직접 쓰지 않으며, 콘텐츠는 맡은 일만 한다', () => {
  const all = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'], skill = Object.fromEntries(all.map((r) => [r, readFileSync('skills/ieum-' + r + '/SKILL.md', 'utf8')]));
  const at = all.map((r) => /^지침 개정 · (\S+)$/m.exec(skill[r])[1]);
  assert.equal(new Set(at).size, 1, at.join());
  const { pickle, ...rest } = skill;
  assert.match(pickle, /업무와 콘텐츠에서는 지시·독려·넘기기·확인만[^]*직접 쓰지 않습니다/);
  assert.match(pickle, /## 의논방/);
  assert.doesNotMatch(pickle, /마지막을 muse로|마지막 글은 뮤즈가|target=muse와/);
  for (const [role, body] of Object.entries(rest)) {
    const part = body.split(/^(?=## )/m).find((x) => x.startsWith('## 콘텐츠 업무'));
    assert.ok(part, role);
    for (const word of ['주제와 사실', '글과 그림', '사실 | ', '그림만', '검수(앞 버전', '사진 보기', 'brief.task', '사진 | 1 |', '합격', 'op":"look"', '직접 게시하지 마세요']) assert.ok(part.includes(word), role + ' · ' + word);
    assert.match(part, /주제와 사실을 맡았을 때만[^\n]*웹/, role);
  }
  assert.doesNotMatch(rest.muse, /마지막 글 완성/);
});
