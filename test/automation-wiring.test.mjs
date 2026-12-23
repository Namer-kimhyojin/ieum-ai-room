import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const read = (n) => readFileSync('ui/' + n + '.js', 'utf8');

function setup() {
  const calls = [],
    notices = [],
    store = new Map();
  const modal = {
    open: false,
    close() {
      this.open = false;
    },
    addEventListener() {},
    querySelector() {
      return null;
    },
  };
  const model = {
    id: 3,
    title: '시험 토론',
    status: 'open',
    participants: ['pickle', 'duet'],
    files: [{ file_id: 9, name: '공고.txt' }],
  };
  const replies = {
    'drive/status': { configured: true, connected: true },
    'drive/list': { files: [{ id: 'drive1', name: '공유 문서', size: 500 }] },
    'drive/debate-import': { file: { file_id: 5 } },
    'drive/debate-export': { name: '내 사본', url: 'https://drive.google.com/file/d/sample/view' },
  };
  const context = {
    clearTimeout() {},
    setTimeout() {},
    window: { addEventListener() {} },
    DEMO: false,
    agentView: false,
    role: 'owner',
    mode: 'debate',
    state: { compose_workspace: 'A' },
    URL,
    modal,
    names: { pickle: '피클', duet: '듀엣' },
    isOwner: () => context.role === 'owner',
    h: String,
    action: (text, op, icon, style, attrs) => '<button ' + attrs + '>' + text + '</button>',
    $: (selector) => (selector === '.dbf' ? { dataset: { room: '3' } } : null),
    dialog(title, body) {
      modal.open = true;
      modal.html = title + body;
    },
    toast(s) {
      notices.push(s);
    },
    error(s) {
      if (s) throw Error(s);
    },
    api: async (path, body) => {
      calls.push([path, structuredClone(body)]);
      assert.ok(Object.hasOwn(replies, path), path);
      return replies[path];
    },
    sessionStorage: {
      setItem(k, v) {
        store.set(k, v);
      },
      getItem: (k) => store.get(k),
      removeItem: (k) => store.delete(k),
    },
    location: {
      origin: 'https://example.test',
      href: 'https://example.test/room?drive=connected',
      assign() {
        throw Error('navigation blocked');
      },
    },
    history: { replaceState() {} },
    openDebateFromBoard: async (id) => {
      context.resumed = id;
    },
  };
  const api = runInNewContext(
    read('files') + '\n;({openDebateDrive,handleFileAction,driveCallbackNotice,resumeDriveSource})',
    context,
  );
  return {
    context,
    api,
    replies,
    modal,
    calls,
    notices,
    store,
    model,
    open: (file, refresh = () => {}) => api.openDebateDrive(model, refresh, file),
    click: (value, id) => api.handleFileAction({ dataset: { value, id } }),
  };
}
test('Drive UI · 토론 참여자와 사본을 확인한 뒤에만 가져오고 갱신 실패와 공유 실패를 구분한다', async () => {
  const x = setup();
  await x.open(null, async () => {
    throw Error('offline');
  });
  assert.match(x.modal.html, /토론 자료실/);
  await x.click('drive-list');
  await x.click('import', 0);
  assert.match(x.modal.html, /피클 · 듀엣/);
  assert.deepEqual(
    x.calls.map((c) => c[0]),
    ['drive/status', 'drive/list'],
  );
  await x.click('drive-import', 0);
  assert.deepEqual(x.calls.at(-1), ['drive/debate-import', { id: 3, drive_id: 'drive1', consent: true }]);
  assert.equal(x.modal.open, false);
  assert.match(x.notices.at(-1), /다시 가져오지/);
  await x.click('drive-import', 0);
  assert.equal(x.calls.length, 3);
});
test('Drive UI · 내보내기는 본인의 비공개 사본으로 제한하고 계정 전환과 비서 접근을 차단한다', async () => {
  const x = setup();
  await x.open(x.model.files[0]);
  assert.match(x.modal.html, /어디로 보낼까요/);
  assert.equal(x.calls.length, 0, '보낼 곳을 고르기 전에는 묻지 않는다');
  await x.click('export-drive', 9);
  assert.match(x.modal.html, /비공개 사본/);
  assert.equal(x.calls.length, 1);
  await x.click('drive-export', 9);
  assert.deepEqual(x.calls.pop(), ['drive/debate-export', { id: 3, file_id: 9, consent: true }]);
  await x.open(x.model.files[0]);
  await x.click('export-drive', 9);
  x.context.state.compose_workspace = 'B';
  await x.click('drive-export', 9);
  x.context.role = 'duet';
  await x.open();
  assert.deepEqual(
    x.calls.map((c) => c[0]),
    ['drive/status', 'drive/status'],
  );
});
test('Drive UI · 승인 대기 복구와 복귀는 로그인 주소 없이 토론 번호만 저장한다', async () => {
  const x = setup();
  x.replies['drive/status'] = { configured: true, connected: false, pending: true, revision: 'before' };
  const q = new URLSearchParams({
    client_id: 'example.apps.googleusercontent.com',
    redirect_uri: 'https://example.test/api/drive/callback',
    scope: 'https://www.googleapis.com/auth/drive.file',
    response_type: 'code',
    code_challenge_method: 'S256',
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'false',
    state: 'b'.repeat(80),
    code_challenge: 'a'.repeat(43),
  });
  x.replies['drive/start'] = {
    revision: 'after',
    expires_at: Math.floor(Date.now() / 1000) + 600,
    url: 'https://accounts.google.com/o/oauth2/v2/auth?' + q,
  };
  await x.open();
  assert.match(x.modal.html, /Google 로그인 다시 시작/);
  assert.match(x.modal.html, /먼저 저장/);
  await x.click('drive-start');
  assert.match(x.modal.html, /Google 로그인 열기/);
  assert.deepEqual([...x.store.values()], ['debate:3']);
  x.api.driveCallbackNotice([]);
  await x.api.resumeDriveSource();
  assert.equal(x.context.resumed, 3);
  assert.equal(x.store.size, 0);
  assert.match(x.notices[0], /토론 자료/);
});
test('선택 시험 표시는 펼치기 전 요약에서 확인할 수 있다', () => {
  for (const name of ['assignment-check', 'pilot'])
    assert.match(read(name), /<summary>[^<]+<span class="optional-check">선택 시험<\/span><\/summary>/);
});
