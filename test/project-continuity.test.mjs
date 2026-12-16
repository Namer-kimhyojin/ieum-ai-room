import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';

// The real controller, shared planner and document modules run in a local VM.
// Use the built Worker with in-memory storage and a simulated DOM. No network access.
import {
  fixture,
  account,
  owner as origOwner,
  other,
  origin,
  worker,
  education,
} from './project-fixture.mjs';
const src = await (await worker.fetch(new Request(origin + '/app.js'), {})).text();
async function workspace(actor = 'owner', options = {}) {
  const nodes = new Map(),
    blobs = new Map(),
    handlers = {},
    calls = [],
    downloads = [];
  class PreviewURL extends URL {
    static createObjectURL(blob) {
      const key = 'blob:' + crypto.randomUUID();
      blobs.set(key, blob);
      return key;
    }
    static revokeObjectURL(key) {
      blobs.delete(key);
    }
  }
  function node(id) {
    if (!nodes.has(id))
      nodes.set(id, {
        innerHTML: '',
        textContent: '',
        open: false,
        removeAttribute() {},
        listeners: [],
        addEventListener(name, fn) {
          if (name === 'close') this.listeners.push(fn);
        },
        replaceChildren() {
          this.innerHTML = '';
        },
        focus() {},
        showModal() {
          this.open = true;
        },
        close() {
          this.open = false;
          this.listeners.forEach((fn) => fn());
        },
      });
    return nodes.get(id);
  }
  const owner = actor === 'owner';
  const ctx = {
    crypto,
    AbortController,
    performance,
    URLSearchParams,
    Uint8Array,
    TextEncoder,
    TextDecoder,
    CompressionStream,
    Response,
    Blob,
    URL: PreviewURL,
    location: new URL((owner ? '/room' : '/agent') + '#compose', 'https://compose.example'),
    document: {
      querySelector: node,
      querySelectorAll: () => [],
      addEventListener(k, fn) {
        handlers[k] = fn;
      },
      createElement: () => ({
        click() {
          downloads.push(this.download);
        },
        remove() {},
      }),
      body: { append() {} },
    },
    window: {
      addEventListener(k, v) {
        handlers['window-' + k] = v;
      },
      scrollTo() {},
    },
    history: { replaceState() {} },
    setTimeout(fn, ms) {
      if (ms === 20000) options.serverTimeout = fn;
    },
    clearTimeout() {},
    setInterval() {},
    fetch: async (path, opts = {}) => {
      const body = opts.body ? JSON.parse(opts.body) : undefined;
      const who = options.actor === null ? {} : account(options.actor || origOwner);
      const result = await options.fixture.request(path, body, { ...who, ...opts.headers });
      calls.push({ path, body, status: result.status, headers: opts.headers });
      return result;
    },
  };
  await runInNewContext(src, ctx);
  const html = (id = '#root') => node(id).innerHTML;
  const input = (cp, v) =>
    handlers.input({ target: { dataset: { cp }, value: String(v), checked: v === true } });
  const button = (value, id = '') => {
    // Dynamic slots are separate nodes in the mock, just as the handlers update them.
    const page = ['use-capacity', 'undo-capacity'].includes(value)
      ? html('#cp-match-' + id)
      : html(node('#modal').open ? '#modal' : '#root');
    const patt = ['refresh', 'resume-compose', 'jobs', 'compose'].includes(value)
      ? 'data-action="' + value + '"'
      : 'data-action="compose-op" data-value="' + value + '" data-id="' + id + '"';
    const offset = page.indexOf(patt);
    assert.ok(
      offset >= 0,
      'missing ' +
        patt +
        '  ' +
        node('#composer .error').textContent +
        '  ' +
        node('#root .error').textContent +
        '  ' +
        page.replace(/<[^>]+>/g, ' ').slice(-300),
    );
    const button = page.slice(offset, page.indexOf('>', offset));
    const dataset = Object.fromEntries(
      [...button.matchAll(/data-(\w+)="([^"]*)"/g)].map((m) => [m[1], m[2]]),
    );
    return { dataset, disabled: button.includes('disabled') };
  };
  const click = async (value, id = '') => {
    const b = button(value, id);
    assert.ok(!b.disabled, 'button disabled: ' + value);
    return handlers.click({ target: { closest: () => b } });
  };
  return { ctx, calls, input, click, button, html, node, downloads, handlers };
}
test('401 reauth guarded, 6 formats review, suspend finalize on auth expiry, retry then clone', async (t) => {
  const f = fixture(t),
    opts = { fixture: f };
  const { calls, input, click, button, html, node, downloads, handlers } = await workspace('owner', opts);
  await click('sample');
  await click('formats', 'all');
  input('d.notice', '일시: 2027년 3월 20일 오후 3시');
  assert.match(html('#cp-validation'), /시작 시각/);
  input('d.notice', '정원은 총 200명');
  assert.match(html('#cp-validation'), /정원/);
  input('d.notice', '특별 입력 문안');
  await click('preview');
  assert.equal([...html().matchAll(/data-value="download-local"/g)].length, 6);
  assert.equal(calls.length, 1);
  opts.actor = null;
  await click('save');
  const requestId = calls.at(-1).body.request_id;
  assert.equal(calls.at(-1).status, 401);
  let blocked = false;
  handlers['window-beforeunload']({
    preventDefault() {
      blocked = true;
    },
  });
  assert.equal(blocked, true);
  assert.doesNotMatch(html(), /특별 입력 문안/);
  assert.match(html(), /이어서 작성/);
  opts.actor = other;
  await click('resume-compose');
  assert.doesNotMatch(html(), /특별 입력 문안/);
  assert.match(node('#root .error').textContent, /다릅니다/);
  opts.actor = origOwner;
  await click('resume-compose');
  assert.match(html(), /특별 입력 문안/);
  assert.equal((await f.api('/api/projects', { op: 'list' })).projects.length, 0);
  await click('save');
  assert.equal(calls.at(-1).status, 200);
  assert.equal(calls.at(-1).body.request_id, requestId);
  await click('render');
  assert.equal(calls.at(-1).status, 200);
  f.env.IEUM_EXTENSIONS_DISABLED = '1';
  await click('refresh');
  assert.equal(button('approve').disabled, true);
  await click('download', 4);
  assert.match(downloads.at(-1), /pptx/);
  delete f.env.IEUM_EXTENSIONS_DISABLED;
  await click('refresh');
  await click('approve');
  await click('confirm');
  for (let i = 0; i < 7; i++) input('inspected.' + i, true);
  input('report', '검수 확인');
  opts.actor = other;
  await click('finalize');
  await click('confirm');
  assert.equal(calls.at(-1).status, 401);
  assert.doesNotMatch(html(), /검수 확인/);
  assert.match(html(), /이어서 작성/);
  opts.actor = origOwner;
  await click('resume-compose');
  assert.match(html(), /검수 확인/);
  assert.match(html(), /0 \/ 7/);
  for (let i = 0; i < 7; i++) input('inspected.' + i, true);
  await click('finalize');
  await click('confirm');
  assert.match(html(), /제작 완료/);
  await click('clone');
  assert.match(html(), /특별 입력 문안/);
});
test('copy adopted changes via actual Worker, preserving accepted notice and schedule', async (t) => {
  const f = fixture(t),
    opts = { fixture: f };
  const duet = await f.role('duet'),
    muse = await f.role('muse');
  let p = await f.authorize(await f.authorize(await f.save(), 'duet'), 'muse');
  const steps = p.plan.steps.filter((s) => ['docx', 'pdf'].includes(s.id));
  p = await f.assign(p, steps);
  for (const [id, agent, text] of [
    ['docx', duet, '채택된 새 순서'],
    ['pdf', muse, '채택된 새 문안'],
  ]) {
    await agent(f.act(p, id, 'submit', { text }));
    p = await f.api('/api/step', f.act(await f.get(p), id, 'accept'));
  }
  const { input, click, html, calls } = await workspace('owner', opts);
  await click('list');
  await click('open', p.id);
  await click('render-accepted');
  await click('confirm');
  assert.match(html(), /채택된 새 순서/);
  await click('approve');
  await click('confirm');
  for (let i = 0; i < 4; i++) input('inspected.' + i, true);
  input('report', '검수 완료');
  await click('finalize');
  await click('confirm');
  await click('clone');
  assert.match(html(), /채택된 새 문안/);
  assert.match(html(), /채택된 새 순서/);
  assert.doesNotMatch(html(), /검수 완료/);
  await click('save');
  const copied = await f.get({ id: p.id + 1 });
  assert.equal(copied.input.notice, '채택된 새 문안');
  assert.equal(copied.input.schedule, '채택된 새 순서');
  assert.equal(copied.steps.length, 0);
  assert.equal(copied.status, 'draft');
});
test('list long, query previously 200th+ and enter, protect draft', async (t) => {
  const f = fixture(t),
    opts = { fixture: f };
  const first = await f.save(education({ title: '아주 오래된 예시' }));
  const insert = f.sql.prepare(
    'INSERT INTO ieum_project(owner,request_id,version,title,status,body,change_id,updated) VALUES(?,?,1,?,?,?,?,?)',
  );
  for (let i = 1; i <= 221; i++)
    insert.run(
      origOwner,
      'request-' + i,
      '테스트 ' + i,
      'final',
      '{}',
      'rev-' + i,
      '2100-01-01T00:00:00.000Z',
    );
  const { click, input, html, node, handlers } = await workspace('owner', opts);
  await click('sample');
  input('d.notice', '작성중');
  await click('list');
  for (let i = 0; i < 5; i++) await click('list', 'more');
  assert.match(html(), /222건 표시/);
  assert.match(html(), /아주 오래된 예시/);
  const target = node('#cp-list-query');
  target.id = 'cp-list-query';
  target.value = '#' + first.id;
  await handlers.keydown({ key: 'Enter', target, preventDefault() {} });
  assert.match(html(), /1건 표시/);
  assert.match(html(), /아주 오래된 예시/);
  await click('open', first.id);
  assert.match(html('#modal'), /버리고 계속/);
  node('#modal').close();
  await click('back');
  assert.match(html(), /작성중/);
});
test('unsaved reason after recovery followed by refresh', async (t) => {
  const f = fixture(t),
    opts = { fixture: f };
  const { click, input, html, node, handlers } = await workspace('owner', opts);
  await click('sample');
  await click('save');
  await click('render');
  input('reason', '복구한 검토 사유');
  opts.actor = null;
  await click('reject');
  await click('confirm');
  assert.match(html(), /이어서 작성/);
  opts.actor = origOwner;
  await click('resume-compose');
  assert.match(html(), /복구한 검토 사유/);
  await click('refresh');
  assert.equal(node('#modal').open, true);
  assert.match(html('#modal'), /버리고 계속/);
  assert.match(html(), /복구한 검토 사유/);
});

test('only the selected quantity follows the current capacity once, with undo, before saving', async (t) => {
  const f = fixture(t);
  const { input, click, html, calls } = await workspace('owner', { fixture: f });
  await click('sample');
  input('d.capacity', '120');
  assert.equal(calls.length, 1);
  await click('use-capacity', 2);
  assert.match(html(), /160,000원 초과/);
  await click('undo-capacity', 2);
  assert.doesNotMatch(html(), /160,000원 초과/);
  await click('use-capacity', 2);
  input('d.capacity', '125');
  assert.equal(calls.length, 1);
  await click('save');
  const p = await f.get({ id: 1 });
  assert.deepEqual(
    p.input.items.map((i) => i.quantity),
    [2, 1, 120, 1],
  );
  assert.equal(p.input.capacity, 125);
  assert.equal(p.input.confirmed.capacity, false);
});
test('workspace comparison value cannot authenticate a request or transfer it to another account', async (t) => {
  const f = fixture(t),
    state = await f.api('/api/state');
  const headers = { 'X-Ieum-Workspace': state.compose_workspace };
  assert.match(state.compose_workspace, /^[a-f0-9]{64}$/);
  const body = f.mutation(null, { op: 'save', input: education() });
  for (const creds of [{}, account(other)])
    await f.denied('/api/projects', body, { ...creds, ...headers }, 401);
  const p = await f.api('/api/projects', body, { ...account(origOwner), ...headers });
  assert.equal(p.status, 'draft');
  assert.equal(p.compose_writable, true);
  f.env.IEUM_COMPOSE_DISABLED = '1';
  assert.equal((await f.get(p)).compose_writable, false);
  const a = await f.browser('muse');
  assert.equal((await f.api('/role-api/state', undefined, a)).compose_workspace, undefined);
  assert.equal((await f.api('/api/projects', { op: 'list' }, account(other))).projects.length, 0);
});
