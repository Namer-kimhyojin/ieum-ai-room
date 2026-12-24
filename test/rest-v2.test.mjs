// REST v2(/api/v2): MCP를 못 쓰는 환경의 도구 주소. 명세만 보고도 쓸 수 있고, 거절하면 무엇을 고칠지 알려 준다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, origin, owner, pickleMakes, worker } from './project-fixture.mjs';

const roles = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
const id = () => crypto.randomUUID();
const job = (changes = {}) => ({ request_id: id(), title: '안내문', source: '12월 20일 14시', dispatch: true, ...changes });
async function setup(t, ...who) {
  const f = fixture(t);
  pickleMakes(f.sql, owner);
  const keys = {};
  for (const role of who) keys[role] = (await f.api('/api/key', { role })).key;
  const send = (path, role, { method = 'POST', body } = {}) =>
    worker.fetch(new Request(origin + path, { method, body, headers: { ...(role ? { Authorization: 'Bearer ' + keys[role] } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) } }), f.env);
  const call = async (role, name, args = {}) => {
    const response = await send('/api/v2/tools/' + name, role, { body: JSON.stringify(args) });
    return { status: response.status, ...(await response.json()) };
  };
  const spec = async (query = '') => (await (await send('/api/v2/openapi.json' + query, null, { method: 'GET' })).json()).paths;
  return { f, keys, send, call, spec };
}
const fields = (paths, name) => paths['/api/v2/tools/' + name].post.requestBody.content['application/json'].schema;

test('REST v2 · 역할 없는 명세에는 이름이 같은 도구의 칸과 동작이 역할을 합쳐 모두 있다', async (t) => {
  const { spec, call } = await setup(t, 'pickle');
  const all = await spec();
  for (const role of roles)
    for (const query of ['?role=' + role, '?role=' + role + '&auth=key'])
      for (const [path, { post }] of Object.entries(await spec(query))) {
        const name = path.split('/').pop(), own = post.requestBody.content['application/json'].schema, merged = fields(all, name);
        for (const [key, field] of Object.entries(own.properties)) {
          assert.ok(merged.properties[key], `${name} ${key} (${role})`);
          for (const value of field.enum || []) assert.ok(merged.properties[key].enum.includes(value), `${name} ${key}=${value} (${role})`);
        }
        // 다른 역할에게 없는 칸을 필수로 적지 않는다.
        for (const key of merged.required) assert.ok(own.required.includes(key), `${name} 필수 ${key} (${role})`);
      }
  // 명세에 보이는 대로 부르면 된다.
  const made = await call('pickle', 'ieum_debate', { action: 'create', consent: true, title: '토론', goal: '목표', participants: ['pickle', 'duet'], request_id: id() });
  assert.equal(made.status, 200, made.error);
  // 합친 결과가 역할별 명세를 바꾸지 않는다.
  assert.ok(!fields(await spec('?role=dots&auth=key'), 'ieum_debate').properties.action.enum.includes('create'));
});

test('REST v2 · 명세의 도구 설명은 300자 안에서 끝나고, 순서와 번호 칸을 설명한다', async (t) => {
  const { spec } = await setup(t);
  const queries = ['', '?auth=key', ...roles.flatMap((r) => ['?role=' + r, '?role=' + r + '&auth=key'])];
  for (const query of queries)
    for (const [path, { post }] of Object.entries(await spec(query))) {
      const label = path + query;
      assert.ok(post.description.length > 0 && post.description.length <= 300, label + ' ' + post.description.length + '자');
      assert.match(post.description, /[.)]$/, label + ' 말이 끝까지 있어야 한다');
      for (const key of ['version', 'request_id', 'upload_id']) {
        const field = post.requestBody.content['application/json'].schema.properties[key];
        if (field) assert.ok(field.description, label + ' ' + key + ' 설명');
      }
    }
  const all = await spec();
  const text = (name) => all['/api/v2/tools/' + name].post.description;
  for (const name of ['ieum_files', 'ieum_files_dots']) assert.match(text(name), /begin[\s\S]*chunk[\s\S]*finish[\s\S]*submit/);
  for (const name of ['ieum_debate', 'ieum_debate_dots']) assert.match(text(name), /version[\s\S]*request_id/);
  assert.match(text('ieum_post'), /외부 게시는 승인 뒤/);
});

test('REST v2 · 다른 방식으로 부르면 어떻게 보낼지와 Allow를 알려 준다', async (t) => {
  const { send } = await setup(t, 'dots');
  for (const [path, method, allow, hint] of [
    ['/api/v2/tools/ieum_status', 'GET', 'POST', /POST로 보내세요/],
    ['/api/v2/tools', 'POST', 'GET', /GET/],
    ['/api/v2/openapi.json', 'POST', 'GET', /GET/],
  ]) {
    const r = await send(path, 'dots', { method });
    assert.deepEqual([r.status, r.headers.get('allow')], [405, allow], path);
    assert.match((await r.json()).error, hint);
  }
  // 키가 틀렸으면 방식보다 키를 먼저 알린다.
  assert.equal((await send('/api/v2/tools/ieum_status', null, { method: 'GET' })).status, 401);
});

test('REST v2 · 이음 쪽 고장은 5xx 그대로 답해 다시 시도할 수 있게 한다', async (t) => {
  const { f, call, spec } = await setup(t, 'gemini');
  const made = await f.api('/api/jobs', job({ roles: ['gemini'] }));
  const begin = { op: 'begin', id: made.id, name: '결과.md', size: 10, kind: 'result' };
  const bucket = f.env.BUCKET;
  f.env.BUCKET = undefined;
  const down = await call('gemini', 'ieum_files', begin);
  assert.deepEqual([down.status, down.ok], [503, false]);
  assert.match(down.error, /파일 저장소 연결/);
  f.env.BUCKET = bucket;
  assert.equal((await call('gemini', 'ieum_files', begin)).status, 200);
  // 잘못 보낸 요청은 지금처럼 4xx.
  assert.equal((await call('gemini', 'ieum_files', { ...begin, size: 0 })).status, 400);
  assert.ok((await spec('?role=gemini'))['/api/v2/tools/ieum_files'].post.responses[503]);
});

test('REST v2 · 일시정지는 오류 번호 없이 paused로, 꺼 둔 비서는 role_off로 구분한다', async (t) => {
  const { f, call } = await setup(t, 'dots', 'pickle');
  await f.api('/api/roompause', { action: 'pause', until: 'hour' });
  for (const [role, name] of [['dots', 'ieum_checkin'], ['dots', 'ieum_next'], ['pickle', 'ieum_create']]) {
    const paused = await call(role, name, name === 'ieum_create' ? { title: '새 업무', source: '원문', request_id: id() } : {});
    assert.deepEqual([paused.status, paused.ok, paused.paused, paused.role_off], [200, false, true, undefined], name);
    assert.match(paused.error, /일시정지 중/);
  }
  assert.equal(f.sql.prepare('SELECT count(*) n FROM ieum_job').get().n, 0);
  await f.api('/api/roompause', { action: 'resume' });
  await f.api('/api/roleswitch', { action: 'set', role: 'dots', enabled: false });
  const off = await call('dots', 'ieum_checkin');
  assert.deepEqual([off.status, off.ok, off.role_off, off.paused], [403, false, true, undefined]);
  // 권한이 없는 것과 섞이지 않는다.
  const never = await call('pickle', 'ieum_files', { op: 'begin', id: 999, name: 'a.md', size: 1, kind: 'result' });
  assert.deepEqual([never.status, never.role_off, never.paused], [404, undefined, undefined]);
});

test('REST v2·MCP · 틀린 입력은 어느 칸이 왜 틀렸는지 말하고, 받은 값은 되풀이하지 않는다', async (t) => {
  const { f, keys, call } = await setup(t, 'pickle', 'duet', 'gemini');
  const says = async (role, name, args, pattern, status = 400) => {
    const r = await call(role, name, args);
    assert.equal(r.status, status, name + ' ' + r.error);
    assert.match(r.error, pattern);
    assert.doesNotMatch(r.error, /비밀값/);
    return r.error;
  };
  const made = await call('pickle', 'ieum_create', { request_id: id(), title: '순차', source: '원문', roles: ['duet', 'dots'], workflow: 'sequential' });
  const turn = { id: made.result.id, version: 1, text: '결과' };
  // 빠진 칸과 없는 칸
  await says('pickle', 'ieum_create', { request_id: id(), title: '비밀값' }, /^source 칸이 빠졌습니다/);
  await says('pickle', 'ieum_create', { request_id: id(), title: '제목', source: '원문', color: '비밀값' }, /^color 칸은 없는 칸/);
  await says('duet', 'ieum_submit', { ['비밀값'.repeat(20)]: 1, id: 1, text: '결과' }, /없는 칸/);
  await says('duet', 'ieum_status', { memo: '비밀값' }, /^memo 칸은 없는 칸입니다\. 이 도구는 넣을 칸이 없으니 \{\}를 보내세요/);
  // 한도와 종류
  await says('pickle', 'ieum_create', { request_id: id(), title: '비밀값' + '가'.repeat(158), source: '원문' }, /title\) 칸은 160자 이하로 줄이세요\. 지금 161자/);
  await says('duet', 'ieum_submit', { ...turn, text: '가'.repeat(20001), handoff: '인계' }, /text\)? 칸은 20,000자 이하로 줄이세요\. 지금 20,001자/);
  await says('duet', 'ieum_submit', { ...turn, text: ' ' }, /text\)? 칸은 비워 둘 수 없습니다/);
  await says('duet', 'ieum_get', { id: '비밀값' }, /업무 번호\(id\)|^id 칸은 정수로/);
  await says('duet', 'ieum_get', { id: 0 }, /업무 번호\(id\)|^id 칸은 1 이상/);
  await says('pickle', 'ieum_create', { request_id: id(), title: '제목', source: '원문', roles: ['비밀값'] }, /담당\(roles\)은 duet·muse·dots·gemini·grok 가운데/);
  await says('pickle', 'ieum_create', { request_id: id(), title: '제목', source: '원문', roles: [] }, /담당\(roles\)은[\s\S]*한 명 이상/);
  await says('pickle', 'ieum_create', { request_id: id(), title: '제목', source: '원문', roles: ['duet'], auto_assign: 'yes' }, /^auto_assign 칸은 true나 false/);
  // 경우에 따라 필요한 칸
  await says('duet', 'ieum_submit', turn, /handoff/);
  await says('duet', 'ieum_submit', { ...turn, handoff: '가'.repeat(4001) }, /handoff[\s\S]*4,000자 이하/);
  await says('duet', 'ieum_submit', { ...turn, action: 'issue', text: '가'.repeat(1001) }, /사유\(text\)[\s\S]*1,000자 이하/);
  await says('duet', 'ieum_files', { op: 'chunk' }, /upload_id/);
  await says('duet', 'ieum_files', { op: 'list' }, /업무 번호\(id\)/);
  await says('duet', 'ieum_files', { op: 'text' }, /파일 번호\(file_id\)/);
  await says('gemini', 'ieum_thread', { scope: 'job', id: 1, action: 'list', text: '비밀값' }, /list에는 scope·id/);
  const debate = await call('pickle', 'ieum_debate', { action: 'create', consent: true, title: '토론', goal: '목표', participants: ['pickle', 'gemini'], request_id: id() });
  const speak = { action: 'speak', id: debate.result.id, text: '발언' };
  await says('gemini', 'ieum_debate', { ...speak, version: 1 }, /request_id/);
  await says('gemini', 'ieum_debate', { ...speak, request_id: id() }, /version/);
  await says('gemini', 'ieum_debate', { action: 'get' }, /토론 번호\(id\)/);
  await says('gemini', 'ieum_debate', { action: 'file_add', id: debate.result.id, name: '표.png', data: 'AAAAA' }, /파일\(data\)[\s\S]*base64/);
  await says('gemini', 'ieum_project', { action: 'get' }, /제작 요청 번호\(id\)/);
  // 받아 주던 입력은 그대로 받는다.
  assert.equal((await call('duet', 'ieum_submit', { ...turn, handoff: '인계' })).status, 200);
  // 입력이 맞아도 내 차례가 지났으면 입력 탓이 아니라 차례 때문이라고 말한다.
  for (const action of ['issue', 'return']) await says('duet', 'ieum_submit', { ...turn, version: 2, action }, /현재 담당자만/, 403);
  // MCP와 전용 브라우저도 같은 문구를 쓴다.
  const mcp = async (path, credentials, name, args) => {
    const { result } = await f.api(path, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, credentials);
    assert.equal(result.isError, true);
    return result.content[0].text;
  };
  const wrong = { id: '비밀값' };
  assert.match(await mcp('/bridge', { Authorization: 'Bearer ' + keys.duet }, 'ieum_get', wrong), /업무 번호\(id\)|^id 칸은 정수로/);
  assert.match(await mcp('/role-api/rpc', await f.browser('pickle'), 'ieum_get', wrong), /업무 번호\(id\)|^id 칸은 정수로/);
  assert.match(await mcp('/mcp', undefined, 'ieum_get', wrong), /업무 번호\(id\)|^id 칸은 정수로/);
  assert.match(await mcp('/mcp', undefined, 'ieum_next_dots', wrong), /업무 번호\(id\)|^id 칸은 정수로/);
});

test('REST v2·MCP · 토론 자료는 안내한 크기까지 받고, 요청이 너무 크면 한도를 말한다', async (t) => {
  const { f, keys, call, spec, send } = await setup(t, 'dots');
  const room = await f.api('/api/debate', { action: 'create', consent: true, request_id: id(), title: '토론', goal: '목표', participants: ['pickle', 'dots'], rounds: 1 });
  const { data, content } = fields(await spec('?role=dots&auth=key'), 'ieum_debate').properties;
  const png = (size) => {
    const bytes = Buffer.alloc(size, 1);
    Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(bytes);
    return bytes.toString('base64');
  };
  const add = (name, more) => ({ action: 'file_add', id: room.id, name, ...more });
  assert.match(data.description, /350 KB/);
  assert.match(content.description, /15만 자/);
  const most = png(350 * 1024);
  assert.equal(most.length, data.maxLength);
  const image = await call('dots', 'ieum_debate', add('표.png', { data: most }));
  assert.equal(image.status, 200, image.error);
  const text = await call('dots', 'ieum_debate', add('자료.md', { content: '가'.repeat(content.maxLength) }));
  assert.equal(text.status, 200, text.error);
  // 넘으면 REST와 MCP 모두 크기 때문이라고 말한다.
  const large = add('큰 표.png', { data: png(400 * 1024) });
  const rest = await call('dots', 'ieum_debate', large);
  assert.equal(rest.status, 413);
  assert.match(rest.error, /너무 큽니다[\s\S]*50만 바이트 이하/);
  const mcp = await send('/bridge', 'dots', { body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ieum_debate', arguments: large } }) });
  assert.equal(mcp.status, 413);
  assert.match((await mcp.json()).error, /너무 큽니다[\s\S]*50만 바이트 이하/);
  assert.ok(keys.dots);
});
