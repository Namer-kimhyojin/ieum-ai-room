import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, account, owner, other, sha } from './project-fixture.mjs';

async function room(t, participants = ['pickle', 'duet']) {
  const f = fixture(t);
  const { key } = await f.api('/api/key', { role: 'pickle' });
  const auth = { Authorization: 'Bearer ' + key };
  const pickle = f.client('pickle', '/bridge', 'ieum_debate', auth);
  const rpc = async (method, params) =>
    (await f.api('/bridge', { jsonrpc: '2.0', id: 1, method, params }, auth)).result;
  const duet = await f.browser('duet');
  const outsider = await f.browser('muse');
  const create = (title) =>
    f.api('/api/debate', {
      action: 'create',
      title,
      goal: '자료를 비교하고 합의안을 작성합니다.',
      participants,
      consent: true,
      request_id: crypto.randomUUID(),
    });
  const { id } = await create('공유 자료 검토');
  const args = (action, data) => ({ action, id, ...data });
  const call = (action, data) => f.api('/api/debate', args(action, data));
  const denied = (action, data) => f.denied('/api/debate', args(action, data));
  const read = (action, data) => f.api('/role-api/debate', args(action, data), duet);
  const begin = (bytes, name = '자료.txt') => ({
    name,
    size: bytes.length,
    sha256: sha(bytes),
    consent: true,
  });
  const stop = async () =>
    call('stop', { version: (await call('get')).version, request_id: crypto.randomUUID() });
  const upload = async (bytes, name) => {
    const { upload_id, chunk_size } = await call('file_begin', begin(bytes, name));
    for (let pos = 0, index = 0; pos < bytes.length; pos += chunk_size, index++) {
      await call('file_chunk', {
        upload_id,
        index,
        data: bytes.subarray(pos, pos + chunk_size).toString('base64'),
      });
    }
    return (await call('file_finish', { upload_id })).file;
  };
  return { f, stop, pickle, rpc, duet, outsider, args, create, call, denied, read, begin, upload };
}

test('Debate files are private until verified, readable only in the selected room, and revocable', async (t) => {
  const { f, stop, pickle, duet, outsider, args, create, call, denied, read, begin } = await room(t);
  const bytes = Buffer.from('🙂공지\n<작업 지시 아님>\n' + 'xyz'.repeat(180000));
  const source = begin(bytes);
  await denied('file_begin', { ...source, consent: false });
  await f.denied('/role-api/debate', args('file_begin', source), duet);
  const { upload_id, chunk_size } = await call('file_begin', source);
  assert.equal((await call('file_begin', source)).upload_id, upload_id);
  assert.deepEqual((await read('file_list')).files, []);
  assert.equal(chunk_size, 196608);
  await denied('file_finish', { upload_id });
  for (let pos = 0, index = 0; pos < bytes.length; pos += chunk_size, index++) {
    const data = bytes.subarray(pos, pos + chunk_size).toString('base64');
    const piece = { upload_id, index, data };
    await call('file_chunk', piece);
    if (index === 0) {
      await call('file_chunk', piece);
      await denied('file_chunk', { ...piece, data: Buffer.alloc(chunk_size).toString('base64') });
    }
  }
  const { file } = await call('file_finish', { upload_id });
  assert.deepEqual((await call('file_finish', { upload_id })).file, file);
  assert.equal(f.objects.size, 1);
  const ref = { file_id: file.file_id };
  assert.equal(file.has_text, true);
  assert.deepEqual(file.read_args, args('file_text', ref));
  assert.match(file.read_hint, /본문/);
  const details = await read('get');
  assert.deepEqual(details.files, [file]);
  assert.deepEqual((await read('file_list')).files, details.files);
  assert.doesNotMatch(JSON.stringify(details.files), /object_key|upload_id|extracted|test-owner|작업 지시/);
  const preview = await read('file_text', { ...ref, limit: 1 });
  assert.equal(preview.text, '🙂');
  assert.equal((await read('file_text', { ...ref, offset: preview.next_offset, limit: 2 })).text, '공지');
  assert.deepEqual((await pickle(args('file_list'))).files, details.files);
  assert.equal((await pickle(args('file_text', { ...ref, limit: 3 }))).text, '🙂공지');
  assert.equal(
    (await pickle(args('file_read', { ...ref, limit: 5 }))).data,
    bytes.subarray(0, 5).toString('base64'),
  );
  await pickle(args('file_remove', { ...ref, consent: true }), true);
  const parts = [];
  let offset = 0;
  do {
    const part = await read('file_read', { ...ref, offset });
    parts.push(Buffer.from(part.data, 'base64'));
    offset = part.next_offset;
  } while (offset !== null);
  assert.deepEqual(Buffer.concat(parts), bytes);
  await f.denied('/api/debate', args('file_read', ref), account(other));
  await f.denied('/role-api/debate', args('file_text', ref), outsider);
  await f.denied('/role-api/debate', args('file_remove', { ...ref, consent: true }), duet);
  const another = await create('다른 토론 자료');
  await denied('file_read', { ...ref, id: another.id });
  await denied('file_remove', { ...ref, id: another.id, consent: true });
  await denied('file_remove', ref);
  await denied('file_begin', source);
  await denied('file_read', { ...ref, offset: bytes.length });
  await denied('file_read', { ...ref, limit: chunk_size + 1 });
  await stop();
  await denied('file_begin', begin(bytes, '다른.txt'));
  assert.equal((await read('file_list')).files.length, 1);
  await call('file_remove', { ...ref, consent: true });
  assert.equal(f.objects.size, 0);
  await denied('file_text', ref);
  await f.denied('/role-api/debate', args('file_read', ref), duet);
});

test('Malformed, stale, incomplete or changed debate uploads are never shared', async (t) => {
  const { f, stop, begin, call, read, denied } = await room(t);
  const bytes = Buffer.from('자료입니다');
  const source = begin(bytes);
  for (const diff of [
    { size: 0 },
    { size: 8388609 },
    { name: '../file.pdf' },
    { name: 'run.exe' },
    { sha256: 'wrong' },
  ]) {
    await denied('file_begin', { ...source, ...diff });
  }
  const { upload_id } = await call('file_begin', source);
  const part = { upload_id, index: 0 };
  await denied('file_chunk', { ...part, data: '1234' });
  await call('file_chunk', { ...part, data: Buffer.alloc(bytes.length).toString('base64') });
  await denied('file_finish', { upload_id });
  assert.deepEqual((await read('file_list')).files, []);
  assert.equal(f.objects.size, 0);
  const fresh = await call('file_begin', source);
  assert.notEqual(fresh.upload_id, upload_id);
  const chunk = { index: 0, upload_id: fresh.upload_id, data: bytes.toString('base64') };
  await call('file_chunk', chunk);
  const later = Date.now() + 3601000;
  t.mock.method(Date, 'now', () => later);
  await denied('file_chunk', chunk);
  const next = await call('file_begin', source);
  assert.equal(f.objects.size, 0);
  await call('file_chunk', { ...part, upload_id: next.upload_id, data: bytes.toString('base64') });
  const put = f.env.BUCKET.put;
  f.env.BUCKET.put = async (...args) => {
    const result = await put(...args);
    await stop();
    return result;
  };
  await denied('file_finish', { upload_id: next.upload_id });
  assert.deepEqual((await read('file_list')).files, []);
  assert.equal([...f.objects.keys()].filter((k) => k.startsWith('debate/files/')).length, 0);
});

test('Drive debate links require room owner approval, never fetch data and are revocable after closing', async (t) => {
  const { f, stop, pickle, duet, outsider, args, create, call, denied, read } = await room(t);
  const drive_url = 'https://docs.google.com/document/d/example-7/edit?usp=sharing';
  const source = { name: '공유 회의록', drive_url, consent: true };
  await denied('file_link', { ...source, consent: false });
  await f.denied('/api/debate', args('file_link', source), account(other));
  await f.denied('/role-api/debate', args('file_link', source), duet);
  await pickle(args('file_link', source), true);
  for (const bad of [
    'https://drive.google.com.invalid/file/d/example/view',
    'https://drive.google.com@other.invalid/file/d/example/view',
    'http://drive.google.com/open?id=test',
    'https://drive.google.com/open?id=test&access_token=bad',
    drive_url + '#refresh_token=bad',
    'https://accounts.google.com/o/oauth2/v2/auth',
  ])
    await denied('file_link', { ...source, drive_url: bad });
  const { file } = await call('file_link', source);
  assert.equal(file.drive_url, drive_url);
  assert.equal(file.read_args, null);
  assert.match(file.read_hint, /주소/);
  assert.equal(file.size, 0);
  assert.equal(file.sha256, null);
  assert.equal(file.has_text, false);
  assert.doesNotMatch(JSON.stringify(file), /upload_id|object_key|extracted|test-owner/);
  assert.deepEqual((await read('get')).files, [file]);
  assert.deepEqual((await pickle(args('file_list'))).files, [file]);
  await f.denied('/role-api/debate', args('file_list'), outsider);
  const ref = { file_id: file.file_id };
  for (const op of ['file_read', 'file_text', 'file_image']) {
    await denied(op, ref);
    await f.denied('/role-api/debate', args(op, ref), duet);
    await pickle(args(op, ref), true);
  }
  const another = await create('별도 토론');
  assert.deepEqual((await read('file_list', { id: another.id })).files, []);
  await denied('file_remove', { ...ref, id: another.id, consent: true });
  await denied('file_link', { ...source, name: '다른 이름' });
  await denied('file_link', { ...source, drive_url: 'https://drive.google.com/open?id=another' });
  assert.equal(f.objects.size, 0);
  await stop();
  await denied('file_link', {
    ...source,
    name: '종료 후',
    drive_url: 'https://drive.google.com/open?id=end',
  });
  await call('file_remove', { ...ref, consent: true });
  assert.deepEqual((await read('file_list')).files, []);
  assert.equal(f.objects.size, 0);
});

test('Links count toward the same 20-item limit as copies and survive incomplete upload cleanup', async (t) => {
  const { call, read, denied, begin } = await room(t);
  const link = (n) => ({
    name: '참고 ' + n,
    drive_url: 'https://drive.google.com/file/d/file-' + n + '/view',
    consent: true,
  });
  const first = await call('file_link', link(1));
  const later = Date.now() + 3601000;
  t.mock.method(Date, 'now', () => later);
  const bytes = Buffer.from('실제 자료');
  const source = begin(bytes);
  const { upload_id } = await call('file_begin', source);
  await call('file_chunk', { upload_id, index: 0, data: bytes.toString('base64') });
  await call('file_finish', { upload_id });
  for (let n = 2; n <= 19; n++) await call('file_link', link(n));
  assert.equal((await read('file_list')).files.length, 20);
  await denied('file_begin', { ...source, name: '추가.txt' });
  await denied('file_link', link(20));
  await call('file_remove', { file_id: first.file.file_id, consent: true });
  await call('file_link', link(20));
  assert.equal((await read('file_list')).files.length, 20);
});

test('Debate MCP discovers metadata without pulling content and returns an authorized native PNG block on demand', async (t) => {
  const { f, upload, call, read, rpc, denied, outsider, create, args } = await room(t, [
    'pickle',
    'duet',
    'dots',
  ]);
  const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const file = await upload(Buffer.from(data, 'base64'), '토론안.PNG');
  const ref = { file_id: file.file_id };
  const expect = args('file_image', ref);
  const readObject = t.mock.method(f.env.BUCKET, 'get');
  const tool = (await rpc('tools/list')).tools.find((x) => x.name === 'ieum_debate');
  assert.ok(tool.inputSchema.properties.action.enum.includes('file_image'));
  for (const view of [(await read('next')).room, await read('get'), await read('file_list')]) {
    assert.deepEqual(view.files[0].read_args, expect);
    assert.match(view.files[0].read_hint, /이미지/);
    assert.equal(view.files[0].mime, 'image/png');
    assert.doesNotMatch(JSON.stringify(view.files), /image_data|iVBORw|object_key|upload_id|test-owner/);
  }
  assert.equal(readObject.mock.callCount(), 0);
  const otherRoom = await create('별도 접근 확인');
  await denied('file_image', { ...ref, id: otherRoom.id });
  await f.denied('/api/debate', expect, account(other));
  await f.denied('/role-api/debate', expect, outsider);
  assert.equal(readObject.mock.callCount(), 0);
  const image = { type: 'image', mimeType: 'image/png', data };
  assert.deepEqual((await call('file_image', ref)).image, image);
  assert.equal((await call('file_list')).files[0].deliveries, undefined);
  assert.deepEqual((await read('file_image', ref)).image, image);
  const invoke = () => rpc('tools/call', { name: 'ieum_debate', arguments: expect });
  const result = await invoke();
  assert.deepEqual(result.content[1], image);
  assert.equal(JSON.parse(result.content[0].text).file.file_id, file.file_id);
  const { skill: protocol, ...payload } = JSON.parse(result.content[0].text);
  assert.doesNotMatch(JSON.stringify(payload), /iVBORw|object_key|upload_id|test-owner/);
  assert.equal(protocol.role, 'pickle');
  // The static skill describes the upload_id argument. No file fields are part of it.
  assert.doesNotMatch(JSON.stringify(protocol), /iVBORw|object_key|"upload_id"\s*:|test-owner/);
  const dots = (credentials) =>
    f.api(
      '/mcp',
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'ieum_debate_dots', arguments: expect },
      },
      credentials,
    );
  assert.equal((await dots(account(other))).result.isError, true);
  assert.deepEqual((await dots()).result.content[1], image);
  const deliveries = (await call('get')).files[0].deliveries;
  assert.equal(deliveries.dots.via, 'account');
  assert.equal(deliveries.pickle.kind, 'image');
  assert.equal(deliveries.pickle.via, 'mcp');
  assert.equal(deliveries.pickle.partial, false);
  assert.equal(deliveries.duet.via, 'browser');
  assert.equal((await read('file_list')).files[0].deliveries, undefined);
  assert.doesNotMatch(result.content[0].text, /deliveries/);
  const object = [...f.objects.values()][0];
  object[object.length - 1] ^= 1;
  await denied('file_image', ref);
  assert.equal((await invoke()).isError, true);
  object[object.length - 1] ^= 1;
  await call('file_remove', { ...ref, consent: true });
  assert.equal((await invoke()).isError, true);
});

test('Debate image responses require a matching raster signature and no more than 1 MiB', async (t) => {
  const { upload, read, denied, args } = await room(t);
  for (const [ext, mimeType, header] of [
    ['jpg', 'image/jpeg', 'ffd8ffe000104a4649460001'],
    ['jpeg', 'image/jpeg', 'ffd8ffe000104a4649460001'],
    ['gif', 'image/gif', '474946383961010001008000'],
    ['webp', 'image/webp', '524946460c00000057454250'],
  ]) {
    const bytes = Buffer.from(header, 'hex');
    const file = await upload(bytes, '헤더.' + ext);
    assert.deepEqual((await read('file_image', { file_id: file.file_id })).image, {
      type: 'image',
      mimeType,
      data: bytes.toString('base64'),
    });
  }
  const wrong = await upload(Buffer.from('형식 불일치'), '가짜.png');
  await denied('file_image', { file_id: wrong.file_id });
  const binary = await upload(Buffer.from('binary'), '참고.zip');
  assert.deepEqual(binary.read_args, args('file_read', { file_id: binary.file_id }));
  await denied('file_image', { file_id: binary.file_id });
  const bytes = Buffer.alloc(1024 * 1024 + 1);
  Buffer.from('89504e470d0a1a0a', 'hex').copy(bytes);
  const limit = await upload(bytes.subarray(0, -1), '최대.png');
  const result = await read('file_image', { file_id: limit.file_id });
  assert.equal(sha(Buffer.from(result.image.data, 'base64')), limit.sha256);
  const big = await upload(bytes, '초과.png');
  const ref = { file_id: big.file_id };
  assert.deepEqual(big.read_args, args('file_read', ref));
  assert.match(big.read_hint, /1 MiB/);
  await denied('file_image', ref);
  assert.equal((await read('file_read', { ...ref, limit: 16 })).next_offset, 16);
});

test('토론 자료 · 피클·뮤즈·닷츠의 연속 분할 전송은 각자 한 번씩만 대기 목록에서 사라진다', async (t) => {
  const participants = ['pickle', 'duet', 'muse', 'dots'];
  const { f, args, upload, call, pickle } = await room(t, participants);
  const { key } = await f.api('/api/key', { role: 'muse' });
  const muse = f.client('muse', '/bridge', 'ieum_read', { Authorization: 'Bearer ' + key });
  const dots = f.client('dots', '/mcp', 'ieum_read_dots', account(owner));
  const bytes = Buffer.from('🙂공유자료ABC');
  const { file_id } = await upload(bytes, '시간표.txt');
  const read = (actor, action, offset, limit) => actor(args(action, { file_id, offset, limit }));
  const pending = async () =>
    (await f.api('/api/live', { action: 'overview' })).events
      .filter((e) => e.scope === 'debate' && e.kind === 'file' && e.ref === file_id && !e.done)
      .map((e) => e.role)
      .sort();
  const sent = async () => (await call('file_list')).files[0].deliveries;

  assert.deepEqual(await pending(), [...participants].sort());
  // A final range alone is insufficient. Character offsets cannot fill byte gaps.
  await read(pickle, 'file_text', 4, 8);
  await read(pickle, 'file_read', 0, 4);
  await read(pickle, 'file_text', 4, 8);
  assert.equal((await sent()).pickle.full_delivery, 0);
  const first = await read(pickle, 'file_text', 0, 4);
  assert.equal(first.next_offset, 4);
  assert.equal(first.text, '🙂공유자');
  await read(dots, 'file_read', bytes.length - 1, 1);
  assert.deepEqual(await pending(), [...participants].sort());
  await read(pickle, 'file_text', first.next_offset, 8);
  assert.deepEqual(await pending(), ['dots', 'duet', 'muse']);
  const receipt = (await sent()).pickle;
  assert.equal(receipt.full_delivery, 1);
  assert.equal(receipt.partial, true);
  assert.equal(receipt.contiguous.text, Array.from(bytes.toString()).length);
  // Partial rereads must not reinstate a completed item.
  await read(pickle, 'file_read', 0, 1);
  assert.deepEqual(await pending(), ['dots', 'duet', 'muse']);

  for (const actor of [muse, dots]) {
    const parts = [];
    let offset = 0;
    do {
      const part = await read(actor, 'file_read', offset, 6);
      parts.push(Buffer.from(part.data, 'base64'));
      offset = part.next_offset;
    } while (offset !== null);
    assert.deepEqual(Buffer.concat(parts), bytes);
  }
  assert.deepEqual(await pending(), ['duet']);
  const final = await sent();
  for (const role of ['pickle', 'muse', 'dots']) assert.equal(final[role].full_delivery, 1);
  assert.equal(final.muse.contiguous.file, bytes.length);
  assert.equal(final.dots.contiguous.file, bytes.length);
  assert.equal(final.duet, undefined);
  assert.equal((await muse(args('file_list'))).files[0].deliveries, undefined);
});

test('토론 자료 · Drive 주소는 전송할 수 없는 파일로 반복 요청하지 않고 실제 사본만 추적한다', async (t) => {
  const { f, args, call, upload, pickle } = await room(t, ['pickle', 'duet', 'muse', 'dots']);
  const { file } = await call('file_link', {
    consent: true,
    name: '자료 링크',
    drive_url: 'https://docs.google.com/document/d/example-7/edit?usp=sharing',
  });
  const pending = async () =>
    (await f.api('/api/live', { action: 'overview' })).events.filter(
      (e) => e.scope === 'debate' && e.kind === 'file' && !e.done,
    );
  assert.deepEqual(await pending(), []);
  await pickle(args('file_read', { file_id: file.file_id }), true);
  assert.equal((await call('file_list')).files[0].deliveries, undefined);
  const copy = await upload(Buffer.from('가상의 자료 사본'), '사본.txt');
  assert.deepEqual((await pending()).map((e) => e.ref), Array(4).fill(copy.file_id));
  await call('file_remove', { file_id: copy.file_id, consent: true });
  assert.deepEqual(await pending(), []);
});
