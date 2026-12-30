import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// The real controller, shared planner and document modules run in a local VM.
// Network, DOM and server state are simulated. No script is fetched from a site.
const read = (path) => readFileSync(path, 'utf8');
const src = [
  ...['classify', 'plan', 'compose', 'documents', 'notice', 'hangul', 'presentation', 'poster'].map((k) =>
    read(`shared/${k}.js`),
  ),
  `const GUIDE=${read('shared/guide.json')},PROMPTS={};`,
  read('ui/app.js'),
  read('ui/compose.js'),
  read('ui/files.js'),
].join('\n;\n');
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
  const owner = actor === 'owner',
    state = {
      role: actor,
      extensions: options.extensions !== false,
      compose_writable: options.writable !== false,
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
    window: { addEventListener() {}, scrollTo() {} },
    history: { replaceState() {} },
    setTimeout(fn, ms) {
      if (ms === 20000) options.serverTimeout = fn;
    },
    clearTimeout() {},
    setInterval() {},
    fetch: async (path, opts) => {
      const body = opts.body ? JSON.parse(opts.body) : {};
      calls.push({ path, ...body });
      if (path === '/api/state') return Response.json(state);
      if (path.startsWith('/examples/')) {
        if (options.exampleResponse) return options.exampleResponse(opts);
        const example = ctx.composeExample();
        if (path === '/examples/education-all.zip') example.formats = six.slice();
        const files = await ctx.composeBundle(example);
        return new Response(files.find((a) => a.format === 'zip').data, {
          headers: { 'Content-Type': 'application/zip' },
        });
      }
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
          version: (project?.version || 0) + 1,
          input_version: (project?.input_version || 0) + 1,
          previous: project?.input,
          input: body.input,
          plan: ctx.composePlan(body.input),
          status: 'draft',
          title: body.input.title,
          steps: options.steps || [],
          artifacts: [],
          capabilities: {},
          connected: { muse: true },
          events: [],
          warnings: [],
          extensions: options.extensions !== false,
          compose_writable: options.writable !== false,
        };
        return Response.json(project);
      }
      if (path === '/api/artifact') {
        const bytes = generated[body.artifact_id - 1].data.slice();
        if (options.corrupt) bytes[bytes.length - 1] ^= 1;
        return new Response(bytes);
      }
      if (path === '/api/projectcopy') return Response.json({ file: { file_id: 700 } });
      if (path === '/api/projects' && body.op === 'get')
        return Response.json({
          ...project,
          extensions: options.extensions !== false,
          compose_writable: options.writable !== false,
        });
      if (!project || project.version !== body.version)
        return Response.json({ error: '최신 버전을 확인하세요.' }, { status: 409 });
      if (path === '/api/render' && options.hostLimit)
        return new Response('<html>hosting limit</html>', { status: 503 });
      if (path === '/api/render' && options.renderError)
        return Response.json({ error: options.renderError }, { status: 422 });
      project.version++;
      if (path === '/api/render') {
        const answer = (id) => project.steps.find((s) => s.id === id)?.result;
        project.rendered_fields = {};
        if (body.use_accepted && answer('docx')) project.rendered_fields.schedule = answer('docx');
        if (body.use_accepted && answer('pdf')) project.rendered_fields.notice = answer('pdf');
        project.report = (body.use_accepted && answer('report')) || options.staleReport || '';
        project.accepted_report = body.use_accepted ? project.report : '';
        generated = await ctx.composeBundle(
          { ...project.input, ...project.rendered_fields },
          project.input_version,
        );
        if (options.omit) generated = generated.filter((f) => f.format !== options.omit);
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
  // 소유자 화면은 ‘문서 파일 만들기’, 비서 화면은 지침이 가리키는 ‘문서 제작’
  assert.match(html(), /문서 파일 만들기|문서 제작/);
  return { click, input, html, calls, downloads, node, blobs };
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
const six = ['docx', 'xlsx', 'pdf', 'hwpx', 'pptx', 'png'];
const checkedFormats = (html) => [...html.matchAll(/data-cp="formats\.(\w+)" checked/g)].map((m) => m[1]);

test('T02 · owner-only diagnostic compares a fixed sample and never sends or replaces draft data', async () => {
  const ui = await workspace();
  assert.match(ui.html(), /제작 환경 점검/);
  await ui.click('sample');
  ui.input('d.notice', '저장 전 개인 문구');
  await ui.click('preview');
  assert.equal(ui.calls.length, 1);
  await ui.click('diagnostic');
  assert.deepEqual(ui.calls, [{ path: '/api/state' }, { path: '/examples/education-all.zip' }]);
  const panel = ui.html('#cp-diagnostic');
  assert.match(panel, /예시 6종의 ZIP이 일치합니다/);
  assert.match(panel, /기기 제작 \d+ ms · 서버 왕복 \d+ ms/);
  for (const ext of six) assert.ok(panel.includes(ext.toUpperCase() + ' · '));
  const hashes = panel.match(/[a-f0-9]{64}/g);
  assert.equal(hashes.length, 2);
  assert.equal(hashes[0], hashes[1]);
  assert.doesNotMatch(panel, /저장 전 개인 문구/);
  await ui.click('download-local', 0);
  assert.match(ui.downloads[0], /\.docx$/);
  await ui.click('save');
  assert.equal(ui.calls.at(-1).input.notice, '저장 전 개인 문구');
  assert.deepEqual(ui.calls.at(-1).input.formats, six.slice(0, 3));
  const basic = await workspace('owner', { extensions: false });
  assert.match(basic.html(), /중지되어 기본 3종/);
  await basic.click('diagnostic');
  assert.match(basic.html('#cp-diagnostic'), /예시 3종의 ZIP이 일치합니다/);
  assert.equal(basic.calls.at(-1).path, '/examples/education.zip');
  const agent = await workspace('duet');
  assert.doesNotMatch(agent.html(), /제작 환경 점검/);
  await agent.click('diagnostic');
  assert.equal(
    agent.calls.some((c) => c.path.startsWith('/examples/')),
    false,
  );
});

test('T19 · mismatch, oversized ZIP and unavailable server fail closed without switching formats', async () => {
  const opts = {};
  const ui = await workspace('owner', opts);
  await ui.click('sample');
  await ui.click('formats', 'all');
  const headers = { 'Content-Type': 'application/zip' };
  const responses = [
    [new Response('altered', { headers }), /ZIP이 일치하지 않습니다/],
    [new Response('private details', { status: 503 }), /서버가 예시 제작을 중지했습니다/],
    [
      new Response('private details', {
        headers: { ...headers, 'Content-Length': String(8 * 1024 * 1024 + 1) },
      }),
      /8 MiB를 초과/,
    ],
    [new Response(new Uint8Array(8 * 1024 * 1024 + 1), { headers }), /8 MiB를 초과/],
    [
      new Response('private details', { headers: { 'Content-Type': 'text/html' } }),
      /서버 예시를 확인하지 못했습니다/,
    ],
  ];
  for (const [response, issue] of responses) {
    let request;
    opts.exampleResponse = (options) => {
      request = options;
      return response;
    };
    await ui.click('diagnostic');
    assert.equal(request.method, 'GET');
    assert.equal(request.referrerPolicy, 'no-referrer');
    assert.equal(request.body, undefined);
    assert.equal(request.redirect, 'error');
    const html = ui.html('#cp-diagnostic');
    assert.match(html, issue);
    assert.doesNotMatch(html, /private details|ZIP이 일치합니다/);
    assert.match(html, /다시 점검/);
  }
  assert.deepEqual(
    ui.calls.slice(1),
    responses.map(() => ({ path: '/examples/education-all.zip' })),
  );
  await ui.click('save');
  assert.deepEqual(ui.calls.at(-1).input.formats, six);
});

test('T19 · cancellation and timeout recover, suppress duplicate checks and keep edits during a check', async () => {
  const opts = { extensions: false };
  const ui = await workspace('owner', opts);
  await ui.click('sample');
  for (const timeout of [false, true]) {
    const started = Promise.withResolvers();
    opts.exampleResponse = ({ signal }) =>
      new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(new Error('user aborted')));
        started.resolve();
      });
    const checking = ui.click('diagnostic');
    await started.promise;
    ui.input('d.notice', '실행 도중 변경한 문안');
    await ui.click('diagnostic');
    if (timeout) opts.serverTimeout();
    else await ui.click('diagnostic-stop');
    await checking;
    assert.match(ui.html('#cp-diagnostic'), timeout ? /20초 안에/ : /점검을 중단/);
  }
  delete opts.exampleResponse;
  await ui.click('diagnostic');
  assert.match(ui.html('#cp-diagnostic'), /예시 3종의 ZIP이 일치합니다/);
  assert.equal(ui.calls.length, 4);
  await ui.click('save');
  assert.equal(ui.calls.at(-1).input.notice, '실행 도중 변경한 문안');
});

test('T19 · hosting errors offer manual preview without automatically retrying', async () => {
  const ui = await workspace('owner', { hostLimit: true });
  await ui.click('sample');
  await ui.click('save');
  await ui.click('render');
  const message = ui.node('#composer .error').textContent;
  assert.match(message, /상태를 확인/);
  assert.match(message, /수동 검토용 초안/);
  assert.doesNotMatch(message, /html|hosting limit/);
  const requests = ui.calls.length;
  assert.equal(ui.calls.filter((c) => c.path === '/api/render').length, 1);
  await ui.click('page', 'edit');
  await ui.click('preview');
  assert.match(ui.html(), /기기에서 만든 초안/);
  assert.equal(ui.calls.length, requests);
});

test('T47 · direct six-format preview uses the actual generated PNG and releases both image URLs', async () => {
  const { click, input, html, calls, node, downloads, blobs } = await workspace();
  await click('sample');
  assert.deepEqual(checkedFormats(html()), six.slice(0, 3));
  await click('formats', 'all');
  assert.deepEqual(checkedFormats(html()), six);
  assert.match(html(), /한컴오피스 한글과 Microsoft PowerPoint/);
  await click('preview');
  assert.match(html(), /포스터 크게 보기/, node('#composer .error').textContent);
  assert.equal((html().match(/data-value="download-local"/g) || []).length, 6);
  const preview = html().match(/<img alt="안내 포스터 초안" src="([^"]+)"/)[1];
  assert.equal(blobs.get(preview).type, 'image/png');
  const bytes = new Uint8Array(await blobs.get(preview).arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  await click('poster-local', 5);
  const viewer = html('#modal').match(/src="(blob:[^"]+)"/)[1];
  assert.deepEqual(new Uint8Array(await blobs.get(viewer).arrayBuffer()), bytes);
  assert.match(html('#modal'), /PNG 다운로드/);
  node('#modal').close();
  assert.equal(blobs.has(viewer), false);
  await click('download-local', 5);
  assert.match(downloads.at(-1), /^미승인_초안_.*\.png$/);
  input('d.notice', '정원 120명');
  assert.equal(blobs.has(preview), false);
  assert.equal(html('#cp-local'), '');
  assert.match(html('#cp-validation'), /100명/);
  await click('formats', 'basic');
  assert.deepEqual(checkedFormats(html()), six.slice(0, 3));
  assert.deepEqual(
    calls.map((c) => c.path),
    ['/api/state'],
  );
});

test('T43, T45 · missing formats block approval and changed input requires a fresh review of all six originals and ZIP', async () => {
  const options = { omit: 'pptx' };
  const { click, input, html, node, calls, downloads } = await workspace('owner', options);
  await click('sample');
  await click('formats', 'all');
  await click('save');
  assert.deepEqual(calls.at(-1).input.formats, six);
  await click('render');
  assert.match(html(), /PPTX 파일이 없습니다/, node('#composer .error').textContent);
  await click('approve');
  assert.equal(node('#modal').open, false);
  assert.equal(calls.at(-1).path, '/api/render');
  delete options.omit;
  await click('render');
  await click('poster', 5);
  assert.match(html('#modal'), /안내 포스터 미리보기/);
  node('#modal').close();
  options.corrupt = true;
  await click('poster', 5);
  assert.equal(node('#modal').open, false);
  assert.match(node('#composer .error').textContent, /검증 값/);
  delete options.corrupt;
  await click('approve');
  assert.match(html('#modal'), /\.pptx/);
  await click('confirm');
  const first = calls.at(-1).digest;
  input('inspected.5', true);
  await click('page', 'edit');
  input('d.notice', '오전에는 입장할 수 없습니다.');
  await click('save');
  await click('confirm');
  assert.equal(calls.at(-1).op, 'save');
  assert.doesNotMatch(html(), /ZIP 다운로드/);
  await click('render');
  await click('approve');
  await click('confirm');
  assert.notEqual(calls.at(-1).digest, first);
  assert.match(html(), /0 \/ 7개 확인/);
  for (const i of [0, 1, 2, 3, 4, 6]) input('inspected.' + i, true);
  input('report', '파일 검수 완료');
  await click('finalize');
  assert.equal(calls.at(-1).path, '/api/approve');
  input('inspected.5', true);
  await click('finalize');
  await click('confirm');
  assert.equal(calls.at(-1).verified.length, 7);
  assert.equal((html().match(/자료실에 복사/g) || []).length, 6);
  for (const i of [3, 4, 5]) {
    await click('download', i);
    assert.ok(downloads.at(-1).endsWith('.' + six[i]));
    await click('copy-file', i);
    input('job', 'job-44');
    await click('confirm');
    assert.equal(calls.at(-1).artifact_id, i + 1);
  }
});

test('T46, T48 · an unavailable extension is never substituted and a failed render retains the selected inputs', async () => {
  const disabled = await workspace('owner', { extensions: false });
  await disabled.click('sample');
  assert.match(disabled.html(), /data-cp="formats\.hwpx" disabled/);
  await disabled.click('formats', 'all');
  assert.deepEqual(checkedFormats(disabled.html()), six.slice(0, 3));
  await disabled.click('preview');
  assert.equal((disabled.html().match(/data-value="download-local"/g) || []).length, 3);
  assert.equal(disabled.calls.length, 1);
  const opts = { renderError: 'PNG 포스터의 제목을 줄여 주세요.' };
  const ui = await workspace('owner', opts);
  await ui.click('sample');
  await ui.click('formats', 'all');
  await ui.click('save');
  await ui.click('render');
  assert.match(ui.node('#composer .error').textContent, /제목을 줄여/);
  assert.equal(ui.calls.filter((c) => c.path === '/api/render').length, 1);
  assert.doesNotMatch(ui.html(), /ZIP 다운로드/);
  await ui.click('page', 'edit');
  assert.deepEqual(checkedFormats(ui.html()), six);
  await ui.click('page', 'proof');
  delete opts.renderError;
  await ui.click('render');
  opts.extensions = false;
  await ui.click('refresh');
  assert.match(ui.html(), /추가 형식 제작이 일시 중지/);
  assert.match(ui.html(), /data-value="approve"[^>]* disabled/);
  const previous = ui.calls.length;
  for (const op of ['approve', 'render', 'render-accepted', 'finalize']) {
    await ui.click(op);
    assert.equal(ui.node('#modal').open, false);
    assert.match(ui.node('#composer .error').textContent, /일시 중지/);
    assert.equal(ui.calls.length, previous);
  }
  await ui.click('download', 3);
  assert.match(ui.downloads.at(-1), /\.hwpx$/);
  await ui.click('page', 'edit');
  assert.deepEqual(checkedFormats(ui.html()), six);
  await ui.click('preview');
  assert.match(ui.html('#modal'), /자동 대체하지 않습니다/);
});

test('an approved set stays downloadable while generation or all writes are paused', async () => {
  for (const flag of ['extensions', 'writable']) {
    const opts = {};
    const ui = await workspace('owner', opts);
    await ui.click('sample');
    await ui.click('formats', 'all');
    await ui.click('save');
    await ui.click('render');
    await ui.click('approve');
    await ui.click('confirm');
    opts[flag] = false;
    await ui.click('refresh');
    assert.match(ui.html(), /data-value="finalize"[^>]* disabled/);
    await ui.click('download', 6);
    assert.match(ui.downloads.at(-1), /\.zip$/);
    const previous = ui.calls.length;
    await ui.click('finalize');
    assert.match(ui.node('#composer .error').textContent, /일시 중지|읽기 전용/);
    assert.equal(ui.node('#modal').open, false);
    assert.equal(ui.calls.length, previous);
    opts[flag] = true;
    await ui.click('refresh');
    assert.doesNotMatch(ui.html(), /data-value="finalize"[^>]* disabled/);
    for (let i = 0; i < 7; i++) ui.input('inspected.' + i, true);
    ui.input('report', '검수 완료');
    await ui.click('finalize');
    assert.equal(ui.node('#modal').open, true);
    await ui.click('confirm');
    assert.equal(ui.calls.at(-1).path, '/api/finalize-set');
  }
});

test('read-only mode prevents a save but keeps local preview and downloads', async () => {
  const ui = await workspace('owner', { writable: false });
  await ui.click('sample');
  assert.match(ui.html(), /읽기 전용/);
  assert.match(ui.html(), /data-value="save"[^>]* disabled/);
  await ui.click('save');
  assert.match(ui.node('#composer .error').textContent, /읽기 전용/);
  await ui.click('preview');
  await ui.click('download-local', 0);
  assert.match(ui.downloads[0], /\.docx$/);
  assert.equal(ui.calls.length, 1);
});

test('accepted work is shown before rendering, checked against actual output and kept separate from the original', async () => {
  const steps = [
    ['docx', 'duet', '실습 후 질의응답'],
    ['pdf', 'muse', '신분증을 지참해 주세요.'],
    ['report', 'pickle', '모든 검토 완료'],
  ].map(([id, role, result]) => ({
    id,
    label: id,
    role,
    status: 'done',
    fields: ['title'],
    result,
    needs: [],
  }));
  const { click, input, calls, html } = await workspace('owner', { steps });
  await click('sample');
  await click('save');
  assert.match(html(), /채택한 결과로 바로 제작/);
  await click('render-accepted');
  assert.match(html('#modal'), /운영 순서 교체/);
  assert.match(html('#modal'), /안내 문안 교체/);
  assert.match(html('#modal'), /모든 검토 완료/);
  assert.equal(calls.at(-1).path, '/api/projects');
  await click('confirm');
  assert.equal(calls.at(-1).use_accepted, true);
  assert.match(html(), /신분증을 지참/);
  await click('page', 'edit');
  assert.match(html(), /data-cp="d.notice"[^>]*>교육 시작 10분/);
  await click('page', 'proof');
  await click('approve');
  assert.match(html('#modal'), /실습 후 질의응답/);
  await click('confirm');
  assert.match(html(), /data-cp="report"[^>]*>모든 검토 완료/);
  input('report', '직접 수정한 보고');
  for (let i = 0; i < 4; i++) input('inspected.' + i, true);
  await click('finalize');
  await click('confirm');
  assert.equal(calls.at(-1).report, '직접 수정한 보고');
  assert.match(html(), /확정본의 운영 순서와 안내 문안/);
  const beforeCopy = calls.length;
  await click('clone');
  assert.equal(calls.length, beforeCopy);
  assert.match(html(), /data-cp="d.schedule"[^>]*>실습 후 질의응답/);
  assert.match(html(), /data-cp="d.notice"[^>]*>신분증을 지참해 주세요/);
  assert.doesNotMatch(html(), /직접 수정한 보고|모든 검토 완료|확정 완료/);
  await click('save');
  const copied = calls.at(-1);
  assert.equal(copied.op, 'save');
  assert.deepEqual(Object.keys(copied).sort(), ['input', 'op', 'path', 'request_id']);
  assert.deepEqual(copied.input, {
    ...calls.find((c) => c.op === 'save').input,
    schedule: '실습 후 질의응답',
    notice: '신분증을 지참해 주세요.',
  });
  const direct = await workspace('owner', { staleReport: '과거 보고 문안' });
  await direct.click('sample');
  await direct.click('save');
  await direct.click('render');
  await direct.click('approve');
  await direct.click('confirm');
  assert.doesNotMatch(direct.html(), /과거 보고 문안/);
});

// 화면 짜임새: 무엇부터 하면 되는지 먼저 보이고, 가끔 쓰는 것은 접혀 있어야 한다.
const between = (s, from, to) => s.slice(s.indexOf(from), s.indexOf(to, s.indexOf(from)));
const factKeys = ['title', 'date', 'time', 'place', 'capacity', 'budget', 'registration'];

test('제목 줄에는 가장 중요한 단추 하나와 ‘불러오기’ 묶음만 둔다', async () => {
  const { html, click } = await workspace();
  const page = html();
  assert.equal(page.match(/<h1>/g).length, 1);
  assert.match(page, /<div class="page-head"><div class="page-title"><h1>문서 파일 만들기<\/h1>/);
  const head = between(page, 'class="page-actions"', 'class="cp-steps');
  assert.equal(head.match(/class="primary"/g).length, 1);
  assert.match(head, /class="primary" data-action="compose-op" data-value="save"/);
  const menu = between(head, '<details class="cp-load"', '</details>');
  assert.match(menu, /<summary[^>]*>[^<]*(?:<svg.*?<\/svg>)?불러오기<\/summary>/);
  for (const [op, name] of [['sample', '예시 채우기'], ['from-debate', '토론에서 가져오기'], ['list', '저장한 제작'], ['new', '새로 작성']]) {
    assert.match(menu, new RegExp(`data-action="compose-op" data-value="${op}"[^>]*><b>${name}</b>`));
    assert.equal(head.replace(menu, '').includes(`data-value="${op}"`), false, op + ' 단추는 묶음 안에만');
  }
  await click('sample');
  await click('save');
  assert.doesNotMatch(html(), /data-value="sample"/);
});

test('단계 줄은 지금 어디인지 보이고, 휴대폰에서는 1/5로 줄어도 다섯 단계로 갈 수 있다', async () => {
  const { html, click } = await workspace();
  const names = ['자료 입력', '담당 협업', '문안과 파일 승인', '검수·확정', '버전 기록'];
  const steps = () => between(html(), '<nav class="cp-steps', '</nav>');
  assert.match(steps(), /<summary><b>1\/5<\/b>\s*자료 입력/);
  const short = between(steps(), '<details', '</details>');
  for (const [i, key] of ['edit', 'assign', 'proof', 'finish', 'history'].entries()) {
    assert.match(short, new RegExp(`data-value="page" data-id="${key}"`));
    assert.equal(steps().match(new RegExp(`data-id="${key}"[^>]*>.*?${names[i]}`, 'g')).length, 2);
  }
  assert.equal(short.match(/aria-current="step"/g).length, 1);
  await click('sample');
  await click('save');
  assert.match(steps(), /<b>3\/5<\/b>\s*문안과 파일 승인/);
  assert.match(steps(), /<li class="done"><button[^>]*data-id="edit"/);
});

test('만들 문서 여섯 가지를 작은 그림으로 먼저 보여 준 뒤 입력 칸이 나온다', async () => {
  const { html } = await workspace();
  const page = html();
  const gallery = between(page, 'class="cp-docs"', 'class="cp-layout"');
  assert.equal(gallery.match(/<label class="cp-doc">/g).length, 6);
  assert.equal(gallery.match(/<svg/g).length, 6);
  for (const name of ['운영계획서', '세부 예산표', '참가 안내문', '결재용 계획서', '보고용 발표자료', '안내 포스터'])
    assert.match(gallery, new RegExp(name));
  assert.deepEqual(checkedFormats(gallery), six.slice(0, 3));
  assert.ok(page.indexOf('class="cp-docs"') < page.indexOf('공통 정보'));
  assert.match(page, /<h2>미리보기와 내려받기<\/h2>/);
  assert.ok(page.indexOf('미리보기와 내려받기') < page.indexOf('id="cp-local"'));
});

test('공통 정보 칸은 이름·입력·확정만 보이고 출처 일곱 개는 접힌 한곳에 모인다', async () => {
  const { html, input, click, calls } = await workspace();
  const facts = between(html(), 'class="cp-facts"', '<details');
  const sources = between(html(), 'data-fold="sources"', '</details>');
  for (const key of factKeys) {
    assert.match(facts, new RegExp(`data-cp="d\\.${key}"`));
    assert.match(facts, new RegExp(`type="checkbox" data-cp="confirmed\\.${key}"`));
    assert.match(sources, new RegExp(`data-cp="sources\\.${key}"[^>]*value="직접 입력"`));
  }
  assert.doesNotMatch(facts, /data-cp="sources\./);
  assert.doesNotMatch(between(html(), 'data-fold="sources"', '<summary'), / open/);
  assert.match(html(), /0 \/ 7 확정/);
  await click('sample');
  assert.match(html(), /7 \/ 7 확정/);
  input('d.place', '가온홀 2층');
  assert.match(html('#cp-sure'), /6 \/ 7 확정/);
  input('sources.place', '3월 회의 자료');
  input('confirmed.place', true);
  assert.match(html('#cp-sure'), /7 \/ 7 확정/);
  assert.match(html('#cp-origin'), /2가지/);
  await click('save');
  const sent = calls.at(-1).input;
  assert.deepEqual(Object.keys(sent.sources).sort(), [...factKeys].sort());
  assert.equal(sent.sources.place, '3월 회의 자료');
  assert.equal(sent.confirmed.place, true);
});

test('가끔 쓰는 비서 맡기기와 제작 환경 점검은 접혀 있고 내용은 그대로 있다', async () => {
  const { html } = await workspace();
  for (const key of ['helpers', 'check']) assert.match(html(), new RegExp(`<details class="fold" data-fold="${key}"><summary>`));
  const helpers = between(html(), 'data-fold="helpers"', 'data-fold="check"');
  for (const cp of ['d.request', 'requestedRoles.muse', 'excludedRoles.dots']) assert.ok(helpers.includes(`data-cp="${cp}"`), cp);
  assert.match(helpers, /id="cp-plan"[^]*<ol class="thread"/);
});

test('담당 협업은 이음 줄로 순서를 보이고, 버전 기록은 직전 자료를 접어 둔다', async () => {
  const { html, click } = await workspace();
  await click('sample');
  await click('save');
  await click('page', 'assign');
  assert.match(html(), /<ol class="thread" aria-label="맡길 순서">/);
  assert.match(html(), /<span class="avatar owner">/);
  await click('page', 'edit');
  await click('save');
  await click('page', 'history');
  assert.match(html(), /<ol class="cp-log">|아직 기록이 없습니다/);
});

test('꾸밈은 본문 폭(@container)으로 갈리고 새 기준에서 금지한 장식을 쓰지 않는다', () => {
  const css = read('ui/compose.css');
  assert.match(css, /@container room \(max-width: 860px\)/);
  assert.doesNotMatch(css, /gradient|border-left: 3px|box-shadow: 0 3px 14px/);
  // 창 폭으로 갈리는 규칙은 본문 밖에 뜨는 대화상자에만 남는다.
  for (const [, body] of css.matchAll(/@media \(max-width[^{]*\{([^]*?)\n\}/g))
    for (const [, sel] of body.matchAll(/\n  ([^\s}@][^{]*)\{/g)) assert.match(sel, /dialog|#debate-handoff|\.cp-confirm|\.cp-preview/, sel);
});
