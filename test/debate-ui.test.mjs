import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = (path) => readFileSync(path, 'utf8');
const rules = runInNewContext(read('shared/debate.js') + '; debateRules', { structuredClone });
const src = [
  read('shared/debate.js'),
  'const GUIDE=' + read('shared/guide.json') + ', PROMPTS={};',
  read('ui/files.js'),
  read('ui/debate-files.js'),
  read('ui/debate.js'),
  read('ui/app.js'),
].join('\n;\n');
const args = {
  title: '<제목>',
  goal: '공통 기준',
  participants: ['pickle', 'duet', 'muse'],
  rounds: 1,
  options: ['오전', '오후'],
};
const report = {
  summary: '종합',
  agreement: '동의',
  dissent: '소수 의견',
  pending: '미정',
  recommendation: '권고',
};
function initial() {
  return { ...rules.create('owner', args, 100), id: 1, version: 1, updated: 100, files: [] };
}
function post(room, actor, a) {
  return {
    ...rules.apply(room, actor, a, room.updated + 1),
    version: room.version + 1,
    updated: room.updated + 1,
  };
}

// The UI uses its regular #debate route and event dispatcher in a local, isolated VM.
async function workspace(actor = 'owner', room) {
  const nodes = new Map(),
    calls = [],
    handlers = {},
    downloads = [];
  const owner = actor === 'owner';
  const state = { role: actor, agents: [], jobs: [], compose_workspace: owner ? 'workspace' : undefined };
  const fixture = { room, calls, downloads };
  function node(id) {
    if (!nodes.has(id))
      nodes.set(id, {
        id,
        innerHTML: '',
        value: '',
        dataset: {},
        open: false,
        addEventListener() {},
        removeAttribute() {},
        focus() {},
        scrollIntoView() {},
        showModal() {
          this.open = true;
        },
        close() {
          this.open = false;
        },
      });
    return nodes.get(id);
  }
  const ctx = {
    crypto,
    URLSearchParams,
    structuredClone,
    Blob,
    Response,
    TextEncoder,
    TextDecoder,
    URL: {
      createObjectURL(blob) {
        downloads.push(blob);
        return 'blob:mock';
      },
      revokeObjectURL() {},
    },
    location: new URL((owner ? '/room' : '/agent') + '#debate', 'https://example.test'),
    document: {
      querySelector: node,
      querySelectorAll: () => [],
      addEventListener(k, fn) {
        handlers[k] = fn;
      },
      createElement: () => ({ click() {}, remove() {} }),
      body: { append() {} },
    },
    window: { addEventListener() {} },
    setTimeout() {},
    clearTimeout() {},
    setInterval() {},
    fetch: async (path, opts) => {
      if (path === '/api/state') return Response.json(state);
      if (path === '/role-api/check') return Response.json({ status: 'approved' });
      if (path === '/role-api/rpc')
        return Response.json({ result: { content: [{ text: JSON.stringify(state) }] } });
      assert.equal(path, owner ? '/api/debate' : '/role-api/debate');
      const a = JSON.parse(opts.body);
      calls.push(a);
      if (a.action === 'list')
        return Response.json({ rooms: fixture.room ? [fixture.room] : [], next: null });
      if (a.action === 'get') return Response.json(fixture.room);
      if (fixture.interrupted) {
        fixture.interrupted = false;
        throw Error('응답 누락');
      }
      assert.ok(a.request_id);
      assert.equal(a.role, undefined);
      if (a.action === 'create') fixture.room = { ...initial(), ...rules.create(actor, a, 100) };
      else {
        assert.equal(a.version, fixture.room.version);
        fixture.room = post(fixture.room, actor, a);
      }
      return Response.json(fixture.room);
    },
  };
  await runInNewContext(src, ctx);
  fixture.click = (value, id = 1, version = fixture.room?.version) =>
    ctx.click({ dataset: { action: 'debate-op', value, id: String(id), version: String(version) } });
  fixture.input = (key, value) => {
    const el = node('#dt-' + key);
    el.dataset = { draft: key };
    el.type = typeof value === 'boolean' ? 'checkbox' : 'text';
    el.checked = value === true;
    el.value = String(value);
    handlers.input({ target: el });
  };
  fixture.html = () => node('#root').innerHTML;
  fixture.modal = () => node('#modal').innerHTML;
  assert.match(fixture.html(), /id="discussion"/);
  if (room) await fixture.click('open');
  return fixture;
}

test('owner starts a room after consent, recovers a missing response and keeps a note through refresh', async () => {
  const f = await workspace();
  assert.match(f.html(), /새 토론/);
  await f.click('new');
  f.input('title', '시민 교육');
  f.input('goal', '<검토>');
  f.input('mode', 'review');
  f.input('rounds', '2');
  f.input('consent', true);
  f.input('include-muse', false);
  await assert.rejects(f.click('create'), /동의/);
  f.input('consent', true);
  f.interrupted = true;
  await assert.rejects(f.click('create'), /응답 누락/);
  await f.click('create');
  assert.equal(f.calls.at(-1).request_id, f.calls.at(-2).request_id);
  assert.deepEqual(f.calls.at(-1).participants, ['pickle', 'duet', 'dots']);
  assert.equal(f.calls.at(-1).rounds, 2);
  assert.match(f.html(), /상호 검증/);
  assert.match(f.html(), /&lt;검토&gt;/);
  assert.doesNotMatch(f.html(), /data-value="speak"/);
  f.input('text', '새 의견 </textarea>');
  f.input('target', 'dots');
  f.room = post(f.room, 'duet', { action: 'speak', text: '<첫 발언>' });
  await f.click('refresh');
  assert.match(f.html(), /새 의견 &lt;\/textarea&gt;/);
  assert.match(f.html(), /질문 보내기/);
  await f.click('reply', 1);
  await f.click('note');
  assert.equal(f.calls.at(-1).reply_to, 1);
  assert.equal(f.room.focus, 'dots');
  await f.click('pause');
  assert.match(f.html(), /토론 재개/);
  assert.doesNotMatch(f.html(), /data-value="note"/);
  await f.click('resume');
  await f.click('stop');
  assert.equal(f.room.status, 'open');
  assert.match(f.modal(), /토론 중단 확인/);
  await f.click('confirm-stop');
  assert.equal(f.room.status, 'stopped');
});

test('participants can vote out of turn, answer directed questions and see only their controls', async () => {
  const f = await workspace('muse', initial());
  assert.doesNotMatch(f.html(), /data-value="(?:pause|speak|note|conclude|file-share)"/);
  f.input('choice', '0');
  f.input('score', '4');
  f.input('reason', '가까운 장소');
  await f.click('vote');
  assert.equal(f.room.votes.muse.choice, 0);
  assert.match(f.html(), /평균 4.0점/);
  f.room = post(f.room, 'owner', { action: 'note', target: 'muse', text: '왜 그런가요?' });
  await f.click('refresh');
  assert.match(f.html(), /답변 등록/);
  assert.doesNotMatch(f.html(), /id="dt-target"/);
  f.input('text', '이동이 편합니다.');
  await f.click('speak');
  assert.equal(f.room.messages.at(-1).reply_to, 2);
  assert.equal(f.room.turn, 'duet');
});

test('Pickle finishes the discussion, minutes include dissent and handoffs are owner-only', async () => {
  let room = initial();
  for (const actor of ['duet', 'muse']) room = post(room, actor, { action: 'speak', text: '근거 ' + actor });
  const f = await workspace('pickle', room);
  assert.match(f.html(), /최종 보고 작성/);
  await assert.rejects(f.click('conclude'), /토론 요약/);
  for (const [key, value] of Object.entries(report)) f.input(key, value);
  await f.click('conclude');
  await f.click('confirm-conclude');
  assert.match(f.html(), /반대·소수 의견/);
  assert.doesNotMatch(f.html(), /업무로 만들기|문서 제작으로/);
  const g = await workspace('owner', f.room);
  assert.match(g.html(), /업무로 만들기/);
  assert.match(g.html(), /문서 제작으로/);
  await g.click('minutes');
  const txt = await g.downloads[0].text();
  assert.match(txt, /근거 duet/);
  assert.match(txt, /소수 의견/);
});
