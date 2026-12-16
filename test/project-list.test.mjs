import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { fixture, account, owner, other, origin, worker, education } from './project-fixture.mjs';

// Identical timestamps exercise the id tie-breaker across several pages.
function seed(f, count) {
  const insert = f.sql.prepare(
    'INSERT INTO ieum_project(owner,request_id,version,title,status,body,change_id,updated) VALUES(?,?,1,?,?,?,?,?)',
  );
  for (let i = 1; i <= count; i++) {
    const label = i === 1 ? '마을 AI 수업 100%_완료' : '시민 교육 ' + i;
    insert.run(
      owner,
      'req-' + i,
      label,
      i % 2 ? 'draft' : 'final',
      '{}',
      'rev-' + i,
      '2025-01-01T00:00:00.000Z',
    );
  }
}

test('saved projects reach the oldest row across timestamp ties and changes, scoped to their owner', async (t) => {
  const f = fixture(t);
  seed(f, 243);
  const hidden = await f.save(education({ title: '다른 계정 수업' }), undefined, account(other));
  const list = (filters = {}) => f.api('/api/projects', { op: 'list', ...filters });
  const legacy = await list();
  assert.equal(legacy.projects.length, 200);
  assert.deepEqual(Object.keys(legacy.projects[0]).sort(), ['id', 'status', 'title', 'updated', 'version']);
  assert.deepEqual(legacy.next, { id: 44, updated: '2025-01-01T00:00:00.000Z' });
  let page = await list({ limit: 40 });
  const ids = page.projects.map((p) => p.id);
  await f.save(education({ title: '조회 후 추가한 문서' }));
  while (page.next) {
    page = await list({ limit: 40, before: page.next });
    ids.push(...page.projects.map((p) => p.id));
    assert.ok(ids.length <= 243);
  }
  assert.deepEqual(
    ids,
    Array.from({ length: 243 }, (_, i) => 243 - i),
  );
  assert.equal((await list({ query: '#' + hidden.id })).projects.length, 0);
  assert.deepEqual((await list({ query: '다른 계정' })).projects, []);
  assert.deepEqual(
    (await f.api('/api/projects', { op: 'list', before: legacy.next }, account(other))).projects,
    [],
  );
  const second = await list({ before: legacy.next });
  assert.equal(second.next, null);
  assert.equal(second.projects.at(-1).id, 1);
});

test('project title, literal punctuation, number and status filters are applied before paging', async (t) => {
  const f = fixture(t);
  seed(f, 80);
  const list = (query, status = '', before = null) =>
    f.api('/api/projects', { op: 'list', limit: 40, query, status, before });
  for (const query of ['마을', ' ai 수업 ', '%', '_', '#1']) {
    assert.deepEqual(
      (await list(query)).projects.map((p) => p.id),
      [1],
    );
  }
  assert.deepEqual(
    (await list('42')).projects.map((p) => p.id),
    [42],
  );
  assert.deepEqual((await list('#42', 'draft')).projects, []);
  const complete = await list('시민', 'final');
  assert.equal(complete.projects.length, 40);
  assert.equal(complete.next, null);
  assert.ok(complete.projects.every((p) => p.status === 'final'));
  const next = await list('교육');
  assert.equal((await list('교육', '', next.next)).projects.length, 39);
  for (const bad of [
    { query: '가'.repeat(101) },
    { query: [] },
    { status: 'done' },
    { limit: 201 },
    { limit: -1 },
    { before: { id: 0, updated: next.next.updated } },
    { before: { id: 10, updated: 'yesterday' } },
  ])
    await f.denied('/api/projects', { op: 'list', ...bad }, undefined, 400);
});

test('owner list supports more, search, IME-safe Enter, empty status and reset without discarding a draft', async (t) => {
  const f = fixture(t);
  seed(f, 48);
  const handlers = {},
    calls = [],
    nodes = new Map();
  const node = (key) => {
    if (!nodes.has(key))
      nodes.set(key, {
        innerHTML: '',
        textContent: '',
        focus() {},
        addEventListener() {},
        removeAttribute() {},
        close() {},
      });
    return nodes.get(key);
  };
  const src = await (await worker.fetch(new Request(origin + '/app.js'), {})).text();
  const ctx = {
    crypto,
    URLSearchParams,
    Uint8Array,
    TextEncoder,
    TextDecoder,
    Blob,
    URL,
    location: new URL('/room#compose', origin),
    document: {
      querySelector: node,
      querySelectorAll: () => [],
      addEventListener(k, fn) {
        handlers[k] = fn;
      },
      body: { append() {} },
    },
    window: { addEventListener() {}, scrollTo() {} },
    history: { replaceState() {} },
    setTimeout() {},
    clearTimeout() {},
    setInterval() {},
    async fetch(path, opts) {
      const body = opts.body ? JSON.parse(opts.body) : undefined;
      if (body) calls.push(body);
      return f.request(path, body);
    },
  };
  await runInNewContext(src, ctx);
  const html = () => node('#root').innerHTML;
  const click = (value, id = '') => ctx.click({ dataset: { action: 'compose-op', value, id } });
  await click('sample');
  await click('list');
  assert.match(html(), /40건 표시/);
  assert.match(html(), /더 보기/);
  assert.doesNotMatch(html(), /마을 AI/);
  await click('list', 'more');
  assert.match(html(), /48건 표시/);
  assert.equal(calls.at(-1).before.id, 9);
  assert.match(html(), /마을 AI/);
  assert.doesNotMatch(html(), /data-value="list" data-id="more"/);
  const target = node('#cp-list-query');
  target.id = 'cp-list-query';
  target.value = '#1';
  const enter = { key: 'Enter', target, preventDefault() {} };
  const oldCount = calls.length;
  await handlers.keydown({ ...enter, isComposing: true });
  assert.equal(calls.length, oldCount);
  await handlers.keydown(enter);
  assert.equal(calls.at(-1).query, '#1');
  assert.match(html(), /1건 표시/);
  node('#cp-list-status').value = 'final';
  await click('list', 'search');
  assert.match(html(), /조건에 맞는 제작 건이 없습니다/);
  await click('list', 'clear');
  assert.equal(calls.at(-1).query, '');
  assert.equal(calls.at(-1).status, '');
  assert.match(html(), /40건 표시/);
  await click('back');
  assert.match(html(), /시민 AI 교육/);
  assert.ok(calls.every((body) => body.op === 'list'));
});
