// Synthetic UI tests use local bytes. Drive, workspace APIs and the DOM are stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = (path) => readFileSync(path, 'utf8');
const code = [read('ui/files.js'), read('ui/debate-files.js'), 'debateFiles'].join('\n;\n');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const driveURL = 'https://docs.google.com/document/d/sample_12/edit';
const link = { file_id: 2, name: '읽을 자료', drive_url: driveURL, size: 0, created_at: 100 };
function binary(name, bytes) {
  return {
    name,
    file_id: 1,
    size: bytes.length,
    sha256: sha(bytes),
    created_at: 100,
    notice: '본문 추출을 지원하지 않는 형식입니다.',
  };
}
function setup(role = 'owner', files = [], bytes = Buffer.alloc(0)) {
  const calls = [],
    drive = [],
    elements = new Map();
  const d = { id: 42, status: 'open', participants: ['pickle', 'duet'], files };
  const node = (id) => {
    if (!elements.has(id))
      elements.set(id, {
        hidden: true,
        value: '',
        checked: false,
        files: [],
        textContent: '',
        dataset: {},
        scrollIntoView() {},
        replaceChildren(img) {
          this.img = img;
        },
        closest: () => area,
        contains: () => true,
      });
    return elements.get(id);
  };
  const area = {
    isConnected: true,
    dataset: { room: String(d.id) },
    getAttribute: (k) => area[k],
    setAttribute: (k, v) => (area[k] = v),
    querySelector: node,
    querySelectorAll: () => [],
    contains: () => true,
  };
  const ctx = {
    crypto,
    URL,
    URLSearchParams,
    atob,
    btoa,
    File,
    Blob,
    role,
    isOwner: () => role === 'owner',
    names: { pickle: '피클', duet: '듀엣' },
    time: (t) => String(t),
    icon: () => '',
    toast() {},
    h: (v) =>
      String(v ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;'),
    action: (title, action, symbol, cls, extra) => '<button ' + extra + '>' + title + '</button>',
    document: { createElement: (tag) => ({ tag }) },
    api: async (path, body) => {
      assert.equal(path, 'debate');
      assert.equal(body.id, d.id);
      calls.push({ ...body });
      if (body.action === 'file_begin') return { upload_id: 'id', chunk_size: 6 };
      if (body.action === 'file_read') {
        const chunk = bytes.subarray(body.offset, body.offset + 7);
        const end = body.offset + chunk.length;
        return {
          file: files[0],
          data: chunk.toString('base64'),
          next_offset: end < bytes.length ? end : null,
        };
      }
      if (body.action === 'file_text')
        return { file: files[0], text: '<script>본문</script>', next_offset: null };
      return { ok: true };
    },
  };
  const ui = runInNewContext(code, ctx);
  ctx.openDebateDrive = (debate, refresh, file) => drive.push([debate.id, file?.file_id]);
  function input(id, field, value) {
    const el = node('#dbf-' + id);
    el.dataset.dbf = field;
    if (field === 'file') el.files = [value];
    else el.value = value;
    ui.input(el);
  }
  const click = (op, id = '') =>
    ui.click({ dataset: { value: 'file-' + op, file: String(id) }, closest: () => area }, d, async () => {});
  return {
    ui,
    d,
    calls,
    drive,
    html: () => ui.panel(d),
    node,
    input,
    click,
    consent: node('#dbf-consent'),
    status: node('.dbf-status'),
  };
}

test('debate library exposes the owner tools, participant scope, Drive hooks and active/20-file limits', async () => {
  const record = binary('참고.txt', Buffer.from('hello'));
  const w = setup('owner', [record, link]);
  const h = w.html();
  for (const label of [
    '파일 올리기',
    '텍스트 파일 만들기',
    'Drive 링크 추가',
    'Google Drive',
    '원드라이브',
    '드라이브로 보내기',
    '공유 해제',
    '피클 · 듀엣',
  ])
    assert.ok(h.includes(label));
  await w.click('drive');
  await w.click('export', 1);
  await w.click('export', 2);
  assert.deepEqual(w.drive, [
    [42, undefined],
    [42, 1],
  ]);
  w.d.files = Array.from({ length: 20 }, (_, index) => ({ ...record, file_id: index + 1 }));
  assert.doesNotMatch(w.html(), /file-upload|file-link|file-write/);
  w.d.files = [link];
  w.d.status = 'final';
  assert.doesNotMatch(w.html(), /file-upload|file-link|file-download|file-export/);
  assert.match(w.html(), /file-drive/);
  await w.click('remove', 2);
  assert.deepEqual(w.calls, [{ action: 'file_remove', id: 42, file_id: 2, consent: true }]);
});
test('participant can open validated links only, without upload, Drive management, download or revoke for a link', async () => {
  const w = setup('duet', [link]);
  assert.match(w.html(), /Drive에서 열기/);
  assert.match(w.html(), /rel="noopener noreferrer"/);
  assert.doesNotMatch(w.html(), /file-(?:upload|write|link|drive|download|export|remove)/);
  for (const op of ['drive', 'export', 'remove', 'share', 'download']) await w.click(op, 2);
  assert.equal(w.calls.length + w.drive.length, 0);
  w.d.files = [{ ...link, drive_url: 'https://docs.google.com.example.org/document/d/unsafe', name: '<a>"' }];
  assert.doesNotMatch(w.html(), /href=|example.org|<a>/);
  assert.match(w.html(), /&lt;a&gt;/);
});
test('Drive link requires a valid URL and renewed consent on edit, and drafts reset on logout', async () => {
  const w = setup();
  await w.click('link');
  w.input('link-name', 'title', '제안서');
  w.input('link-url', 'url', 'https://example.org/wrong');
  w.consent.checked = true;
  await w.click('share');
  assert.match(w.status.textContent, /공유 주소/);
  w.input('link-url', 'url', driveURL);
  assert.equal(w.consent.checked, false);
  await w.click('share');
  assert.equal(w.calls.length, 0);
  assert.match(w.html(), /제안서/);
  w.consent.checked = true;
  await w.click('share');
  assert.deepEqual(w.calls, [
    { action: 'file_link', id: 42, name: '제안서', drive_url: driveURL, consent: true },
  ]);
  await w.click('link');
  w.input('link-name', 'title', '임시 자료');
  assert.doesNotMatch(w.ui.panel({ ...w.d, id: 56 }), /임시 자료/);
  w.ui.reset();
  assert.doesNotMatch(w.html(), /임시 자료/);
});
test('text and local uploads use the same consent, SHA-256 and bounded upload operations, preserving other drafts', async () => {
  const w = setup();
  await w.click('upload');
  w.input('source', 'file', new File(['원문'], '처음.txt'));
  await w.click('write');
  w.input('name', 'name', '새 문서.md');
  w.input('text', 'text', '검토 내용\n두 번째 줄');
  assert.match(w.html(), /처음.txt/);
  w.consent.checked = true;
  await w.click('share');
  assert.equal(w.calls[0].action, 'file_begin');
  assert.equal(w.calls[0].sha256, sha('검토 내용\n두 번째 줄'));
  assert.equal(w.calls.at(-1).action, 'file_finish');
  const chunks = w.calls.filter((c) => c.action === 'file_chunk').map((c) => Buffer.from(c.data, 'base64'));
  assert.equal(Buffer.concat(chunks).toString(), '검토 내용\n두 번째 줄');
  assert.match(w.html(), /처음.txt/);
  w.node('#dbf-source').files = [];
  await w.click('upload');
  w.consent.checked = true;
  await w.click('share');
  assert.equal(w.calls.filter((c) => c.action === 'file_begin').at(-1).name, '처음.txt');
  assert.doesNotMatch(w.html(), /처음.txt/);
});
test('image previews are on demand and restricted to verified image signatures and digests', async () => {
  for (const [ext, mime, signature] of [
    ['png', 'png', '89504e470d0a1a0a'],
    ['JPG', 'jpeg', 'ffd8ffe0'],
    ['jpeg', 'jpeg', 'ffd8ff'],
    ['gif', 'gif', '474946383961'],
    ['webp', 'webp', '524946460000000057454250'],
  ]) {
    const bytes = Buffer.from(signature, 'hex'),
      record = binary('사진.' + ext, bytes);
    const w = setup('duet', [record], bytes);
    assert.match(w.html(), /이미지 보기/);
    assert.doesNotMatch(w.html(), /본문 추출을 지원하지|data:image/);
    assert.equal(w.calls.length, 0);
    await w.click('image', 1);
    const view = w.node('.dbf-preview');
    assert.equal(view.img?.src, 'data:image/' + mime + ';base64,' + bytes.toString('base64'));
    await w.click('image', 1);
    assert.equal(view.hidden, true);
  }
  const data = Buffer.from('<svg></svg>');
  const unsafe = setup('duet', [binary('사진.svg', data)], data);
  assert.doesNotMatch(unsafe.html(), /이미지 보기/);
  for (const f of [binary('위장.png', data), { ...binary('오류.gif', data), sha256: 'invalid' }]) {
    const w = setup('duet', [f], data);
    await w.click('image', 1);
    assert.equal(w.node('.dbf-preview').img, undefined);
    assert.match(w.status.textContent, /다릅니다|원본과 달라/);
  }
});
test('extracted text is displayed as inert text', async () => {
  const w = setup('duet', [{ ...binary('검토.md', Buffer.from('a')), has_text: true }]);
  await w.click('preview', 1);
  assert.equal(w.node('.dbf-preview').textContent, '<script>본문</script>');
});

test('delivery records and scoped copy prompts are visible to owners only and never for links', () => {
  const record = {
    ...binary('메모.txt', Buffer.from('예시')),
    read_args: { action: 'file_text', id: 42, file_id: 1 },
    deliveries: { duet: { at: 1234, kind: 'text', via: 'oauth', partial: true } },
  };
  const owner = setup('owner', [record]);
  owner.d.participants.push('dots');
  const html = owner.html();
  for (const text of [
    '자료 전송 기록',
    '기록 없음',
    '업데이트 이후',
    '이해 여부',
    '1234 · OAuth',
    '일부 전송',
    '요청 복사',
    '듀엣 역할',
    'ieum_read_dots',
    'ieum_debate_dots',
    '닷츠 전용 MCP는 ieum_read',
    '전용 MCP는 ieum_debate',
    '조회 전용 ieum_read를 사용',
    '다른 도구로 우회하지 말고',
    '토론 #42',
    '자료 #1',
    '&quot;file_id&quot;:1',
    'file_text',
  ])
    assert.ok(html.includes(text), text);
  assert.doesNotMatch(setup('duet', [record]).html(), /자료 전송 기록|요청 복사|1234|file_text/);
  assert.doesNotMatch(
    setup('owner', [{ ...record, ...link, read_args: null }]).html(),
    /자료 전송 기록|요청 복사/,
  );
  assert.doesNotMatch(
    setup('owner', [{ ...record, read_args: { ...record.read_args, id: 5 } }]).html(),
    /요청 복사/,
  );
});
test('transfer guard stops manual refresh and unrelated writes but lets the post-save refresh through', async () => {
  let transferring = true;
  const calls = [];
  const discussion = runInNewContext(read('ui/debate.js') + ';discussion', {
    mode: 'debate',
    role: 'owner',
    state: { compose_workspace: 'test' },
    canPost: () => false,
    clearTimeout() {},
    toast() {},
    action: () => '',
    // 제목 줄과 이음 줄은 ui/app.js에 있는 공통 틀이다
    pageHead: () => '',
    threadLine: () => '',
    // 머리글의 ‘피클이 하나로 정리합니다’는 메인을 맡은 비서 이름을 따른다(ui/app.js mainName)
    mainName: () => '피클',
    workers: [],
    names: {},
    labels: [],
    isOwner: () => true,
    h: String,
    $: () => ({ getAttribute: () => String(transferring) }),
    api: async (p, body) => {
      calls.push(body.action);
      return null;
    },
  });
  discussion.page();
  await discussion.refresh();
  await discussion.click({ dataset: { value: 'list' } });
  assert.deepEqual(calls, []);
  await discussion.refresh(true);
  assert.deepEqual(calls, ['list']);
  transferring = false;
  await discussion.refresh();
  assert.deepEqual(calls, ['list', 'list']);
});

test('a full debate library shows five files at a time and can find off-page attachments by name or number', async () => {
  const files = Array.from({ length: 20 }, (_, index) => ({
    ...binary('발표자료-' + (index + 1) + '.png', Buffer.from('sample')),
    file_id: index + 1,
  }));
  const viewer = setup('duet', files);
  assert.equal((viewer.html().match(/class="library-item dbf-item"/g) ?? []).length, 5);
  assert.match(viewer.html(), /1–5 \/ 20개/);
  assert.doesNotMatch(viewer.html(), /발표자료-20[.]png/);
  await viewer.click('page', 3);
  assert.match(viewer.html(), /16–20 \/ 20개/);
  assert.match(viewer.html(), /발표자료-20[.]png/);
  const search = viewer.node('#search');
  search.dataset.dbf = 'search';
  search.value = '#9';
  viewer.ui.input(search, viewer.d);
  assert.match(viewer.html(), /발표자료-9[.]png/);
  assert.doesNotMatch(viewer.html(), /발표자료-20[.]png/);
  assert.match(viewer.html(), /검색 결과 1개/);
  assert.equal(viewer.calls.length, 0);
});
