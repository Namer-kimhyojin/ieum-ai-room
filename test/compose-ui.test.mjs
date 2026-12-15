import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// The real controller, shared planner and document modules run in a local VM.
// Network, DOM and server state are simulated. No script is fetched from a site.
const read = (path) => readFileSync(path, 'utf8');
const src = [
  ...['classify', 'plan', 'compose', 'documents', 'notice'].map((k) => read(`shared/${k}.js`)),
  `const GUIDE=${read('shared/guide.json')},PROMPTS={};`,
  read('ui/app.js'),
  read('ui/compose.js'),
  read('ui/files.js'),
].join('\n;\n');
async function workspace(actor = 'owner') {
  const nodes = new Map(),
    handlers = {},
    calls = [],
    downloads = [];
  function node(id) {
    if (!nodes.has(id))
      nodes.set(id, {
        innerHTML: '',
        textContent: '',
        open: false,
        removeAttribute() {},
        addEventListener() {},
        focus() {},
        showModal() {
          this.open = true;
        },
        close() {
          this.open = false;
        },
      });
    return nodes.get(id);
  }
  const owner = actor === 'owner',
    state = {
      role: actor,
      agents: [],
      jobs: owner
        ? [
            { id: 44, title: '대상 업무', results: { duet: null } },
            { id: 45, title: '완료한 업무', results: { duet: '결과' }, final: '완료' },
          ]
        : [],
    };
  let project, generated;
  const ctx = {
    crypto,
    URLSearchParams,
    Uint8Array,
    TextEncoder,
    TextDecoder,
    Blob,
    URL,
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
    window: { addEventListener() {}, scrollTo() {} },
    history: { replaceState() {} },
    setTimeout() {},
    clearTimeout() {},
    setInterval() {},
    fetch: async (path, opts) => {
      const body = opts.body ? JSON.parse(opts.body) : {};
      calls.push({ path, ...body });
      if (path === '/api/state') return Response.json(state);
      if (path === '/role-api/check') return Response.json({ status: 'approved' });
      if (path === '/role-api/rpc')
        return Response.json({ result: { content: [{ text: JSON.stringify(state) }] } });
      if (path === '/role-api/step') {
        const step = {
          id: 9,
          version: 7,
          step_id: 'pdf',
          generation: 4,
          status: 'ready',
          label: '참가 안내문',
        };
        if (body.action === 'list') return Response.json({ steps: [step] });
        if (body.action === 'get')
          return Response.json({ ...step, fields: { title: '제작 자료' }, handoffs: ['허용한 부분'] });
        return Response.json({ id: 9, version: 8, ok: true });
      }
      if (path === '/api/projects' && body.op === 'save') {
        project = {
          id: 5,
          version: 1,
          input_version: 1,
          input: body.input,
          plan: ctx.composePlan(body.input),
          status: 'draft',
          title: body.input.title,
          steps: [],
          artifacts: [],
          capabilities: {},
          connected: { muse: true },
          events: [],
          warnings: [],
        };
        return Response.json(project);
      }
      if (path === '/api/artifact') return new Response(generated[body.artifact_id - 1].data);
      if (path === '/api/projectcopy') return Response.json({ file: { file_id: 700 } });
      if (path === '/api/projects' && body.op === 'get') return Response.json(project);
      if (!project || project.version !== body.version)
        return Response.json({ error: '최신 버전을 확인하세요.' }, { status: 409 });
      project.version++;
      if (path === '/api/render') {
        generated = await ctx.composeBundle(project.input, 1);
        project.artifacts = generated.map(({ data, ...a }, i) => ({ ...a, artifact_id: i + 1 }));
        project.status = 'review';
        project.digest = 'review-' + project.version;
      } else if (path === '/api/approve') {
        const approve = body.decision === 'approve';
        project.status = approve ? 'approved' : 'draft';
        project.approval = approve ? { digest: body.digest } : null;
        if (!approve) project.artifacts = [];
      } else if (path === '/api/finalize-set') {
        project.status = 'final';
        project.report = body.report;
      } else if (path === '/api/capability') {
        project.capabilities[body.role] = body.capability;
      } else if (path === '/api/assign') {
        project.steps = body.steps.map((s, i) => ({
          ...s,
          generation: 2,
          status: i === 0 ? 'submitted' : 'waiting',
          result: i === 0 ? '새 문안입니다.' : undefined,
        }));
      } else if (path === '/api/step') {
        project.steps[0].status = 'done';
      } else throw Error('Unexpected request ' + path);
      return Response.json(project);
    },
  };
  await runInNewContext(src, ctx);
  const click = (value, id = '') => ctx.click({ dataset: { action: 'compose-op', value, id: String(id) } });
  const input = (cp, val) =>
    handlers.input({ target: { dataset: { cp }, value: String(val), checked: val === true } });
  const html = (id = '#root') => node(id).innerHTML;
  assert.match(html(), /문서 제작/);
  return { click, input, html, calls, downloads, node };
}

test('local editing, budget validation and preview keep drafts on the device until explicit save', async () => {
  const { click, input, html, calls, node, downloads } = await workspace();
  await click('sample');
  assert.match(html(), /시민 AI 교육/);
  input('items.2.quantity', '101');
  assert.match(html('#cp-totals'), /3,008,000원/);
  assert.match(html('#cp-totals'), /-8,000원/);
  assert.match(html('#cp-validation'), /8,000원 초과/);
  input('items.2.quantity', '100');
  input('d.notice', '정원 120명');
  assert.match(html('#cp-validation'), /100명/);
  input('d.notice', '환영합니다.');
  input('d.registration', '');
  assert.match(html('#cp-validation'), /접수 방법/);
  await click('preview');
  assert.match(html('#modal'), /입력 계속/);
  await click('confirm');
  input('d.registration', '현장 접수');
  input('confirmed.registration', true);
  await click('preview');
  assert.match(html(), /기기에서 만든 초안/, node('#composer .error').textContent);
  await click('download-local', 0);
  assert.match(downloads[0], /^미승인_초안_.*\.docx$/);
  assert.deepEqual(
    calls.map((c) => c.path),
    ['/api/state'],
  );
  input('d.place', '</textarea><img src="x">');
  await click('add');
  assert.doesNotMatch(html(), /<img src="x">|기기에서 만든 초안/);
});

test('owner confirms exact artifacts and can copy a single confirmed file only to a pending job', async () => {
  const { click, input, calls, html, node, downloads } = await workspace();
  await click('sample');
  await click('save');
  assert.equal(calls.at(-1).op, 'save');
  assert.match(calls.at(-1).request_id, /^[\w-]{8,96}$/);
  await click('render');
  assert.match(html(), /ZIP 다운로드/, node('#composer .error').textContent);
  assert.doesNotMatch(html(), /자료실에 복사/);
  await click('approve');
  assert.equal(calls.at(-1).path, '/api/render');
  await click('confirm');
  assert.equal(calls.at(-1).decision, 'approve');
  await click('page', 'proof');
  await click('revoke');
  await click('confirm');
  assert.equal(calls.at(-1).decision, 'revoke');
  await click('render');
  await click('approve');
  await click('confirm');
  const approval = calls.at(-1);
  await click('finalize');
  assert.equal(calls.at(-1), approval);
  for (let i = 0; i < 4; i++) input('inspected.' + i, true);
  input('report', '검토 완료');
  await click('finalize');
  await click('confirm');
  assert.equal(calls.at(-1).digest, approval.digest);
  assert.equal(calls.at(-1).verified.length, 4);
  assert.equal((html().match(/자료실에 복사/g) || []).length, 3);
  await click('download', 3);
  assert.match(downloads[0], /\.zip$/);
  await click('copy-file', 3);
  assert.equal(node('#modal').open, false);
  await click('copy-file', 2);
  assert.match(html('#modal'), /대상 업무/);
  assert.doesNotMatch(html('#modal'), /완료한 업무/);
  await click('confirm');
  assert.equal(calls.at(-1).path, '/api/artifact');
  input('job', 'job-44');
  await click('confirm');
  const copy = calls.at(-1);
  assert.equal(copy.path, '/api/projectcopy');
  assert.equal(copy.job_id, 44);
  assert.equal(copy.artifact_id, 3);
  assert.equal(copy.digest, approval.digest);
  assert.equal(copy.consent, true);
  assert.match(copy.sha256, /^[a-f0-9]{64}$/);
  assert.match(html(), /파일 #700/);
});

test('explicit free capability, field consent and private adoption are separate owner actions', async () => {
  const { click, input, html, calls } = await workspace();
  await click('sample');
  await click('save');
  await click('page', 'assign');
  await click('capability', 'muse');
  assert.equal(calls.at(-1).op, 'save');
  input('cap.muse.remaining', '2');
  input('cap.muse.expires', '2099-12-28T09:00');
  input('cap.muse.verified', true);
  await click('capability', 'muse');
  assert.equal(calls.at(-1).path, '/api/capability');
  input('choose.2', true);
  input('scope.2.0', true);
  await click('assign');
  assert.match(html('#modal'), /시민 AI 교육/);
  assert.doesNotMatch(html('#modal'), /시민회관/);
  assert.equal(calls.at(-1).path, '/api/capability');
  await click('confirm');
  assert.deepEqual(calls.at(-1).steps[0].fields, ['title']);
  assert.deepEqual(calls.at(-1).steps[0].needs, []);
  await click('accept', 0);
  assert.match(html('#modal'), /새 문안입니다/);
  await click('confirm');
  assert.equal(calls.at(-1).action, 'accept');
  assert.deepEqual(calls.at(-1).receivers, []);
  assert.equal(calls.at(-1).share, '');
});

test('role submits a private draft only after confirmation with the assigned version', async () => {
  const { click, input, calls, html } = await workspace('muse');
  await click('tasks');
  await click('task', 0);
  assert.match(html(), /허용한 부분/);
  assert.doesNotMatch(html(), /공통 정보|초안 채택/);
  input('response', '문의사항은 현장에서 알려 주세요.');
  await click('submit');
  assert.equal(calls.at(-1).action, 'get');
  await click('confirm');
  const sent = calls.find((c) => c.action === 'submit');
  assert.equal(sent.path, '/role-api/step');
  assert.equal(sent.generation, 4);
  assert.equal(sent.version, 7);
  assert.equal(sent.step_id, 'pdf');
  assert.equal(sent.text, '문의사항은 현장에서 알려 주세요.');
  assert.equal(calls.at(-1).action, 'list');
});
