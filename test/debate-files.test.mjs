import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, account, other, sha } from './project-fixture.mjs';

async function room(t) {
  const f = fixture(t);
  const { key } = await f.api('/api/key', { role: 'pickle' });
  const pickle = f.client('pickle', '/bridge', 'ieum_debate', { Authorization: 'Bearer ' + key });
  const duet = await f.browser('duet');
  const outsider = await f.browser('muse');
  const create = (title) =>
    f.api('/api/debate', {
      action: 'create',
      title,
      goal: '자료를 비교하고 합의안을 작성합니다.',
      participants: ['pickle', 'duet'],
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
  return { f, stop, pickle, duet, outsider, args, create, call, denied, read, begin };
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
