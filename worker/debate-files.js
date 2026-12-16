// The caller verifies the current role and room membership on every request.
// A pending upload is never published. Object keys and upload IDs are private.
const debateFileFields = 'file_id,name,size,sha256,created_at,notice,extracted IS NOT NULL AS has_text';
const debateFileActive = "status IN ('open','paused','report')";
function debateFileInfo({ file_id, name, size, sha256, created_at, notice, has_text }) {
  return { file_id, name, size, sha256, created_at, notice: notice || '', has_text: !!has_text };
}
async function debateFileList(env, owner, id) {
  const rows = await all(
    env.DB,
    `SELECT ${debateFileFields} FROM ieum_debate_file
    WHERE owner=? AND debate_id=? AND object_key IS NOT NULL ORDER BY file_id DESC`,
    owner,
    id,
  );
  return rows.map(debateFileInfo);
}
const debateChunkKey = (upload, index) => 'debate/pending/' + upload + '/' + index;
const debateChunks = (row) =>
  Array.from({ length: Math.ceil(row.size / fileChunkSize) }, (_, i) => debateChunkKey(row.upload_id, i));
async function debateFileBegin(env, owner, id, a) {
  const bucket = libraryStorage(env);
  ensure(a.consent === true, 403, '토론 참여자 모두에게 공유할지 확인하세요.');
  const name = valid(a.name, 160).normalize('NFC'),
    size = a.size;
  ensure(
    !/[\\/\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069:*?"<>|]/.test(name) &&
      name.lastIndexOf('.') > 0 &&
      Object.hasOwn(libraryTypes, name.slice(name.lastIndexOf('.') + 1).toLowerCase()),
    400,
    '파일 이름과 확장자를 확인하세요.',
  );
  ensure(
    Number.isSafeInteger(size) && size > 0 && size <= fileSizeLimit,
    400,
    '빈 파일은 제외하고 8 MiB 이하로 올리세요.',
  );
  ensure(typeof a.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(a.sha256));
  const now = stamp(),
    digest = a.sha256.toLowerCase();
  const expired = await all(
    env.DB,
    `DELETE FROM ieum_debate_file WHERE file_id IN
    (SELECT file_id FROM ieum_debate_file WHERE owner=? AND object_key IS NULL AND created_at<=? LIMIT 10)
    RETURNING upload_id,size`,
    owner,
    now - 3600,
  );
  await libraryCleanup(bucket, expired.flatMap(debateChunks));
  // Repeat a failed transfer of the same bytes without creating a second entry.
  const pending = await first(
    env.DB,
    `SELECT upload_id FROM ieum_debate_file WHERE owner=? AND debate_id=? AND
    name=? AND size=? AND sha256=? AND object_key IS NULL AND created_at>?`,
    owner,
    id,
    name,
    size,
    digest,
    now - 3600,
  );
  if (pending) return { upload_id: pending.upload_id, chunk_size: fileChunkSize };
  const row = await first(
    env.DB,
    `INSERT INTO ieum_debate_file(owner,debate_id,name,size,sha256,upload_id,created_at)
    SELECT owner,id,?,?,?,?,? FROM ieum_debate WHERE owner=? AND id=? AND ${debateFileActive}
    AND NOT EXISTS (SELECT 1 FROM ieum_debate_file WHERE owner=? AND debate_id=? AND name=? AND object_key IS NOT NULL)
    AND (SELECT count(*) FROM ieum_debate_file WHERE owner=? AND debate_id=? AND object_key IS NOT NULL)<20
    AND (SELECT count(*) FROM ieum_debate_file WHERE owner=? AND object_key IS NULL)<10
    RETURNING upload_id`,
    name,
    size,
    digest,
    random(),
    now,
    owner,
    id,
    owner,
    id,
    name,
    owner,
    id,
    owner,
  );
  ensure(row, 409, '같은 이름이 있거나 업로드 한도에 도달했습니다. 토론 상태와 자료 목록을 확인하세요.');
  return { upload_id: row.upload_id, chunk_size: fileChunkSize };
}
async function debateFileTransfer(env, owner, id, a) {
  const bucket = libraryStorage(env),
    handle = valid(a.upload_id, 40);
  ensure(/^[a-f0-9]{40}$/.test(handle));
  const row = await first(
    env.DB,
    `SELECT ${debateFileFields},upload_id,object_key FROM ieum_debate_file
    WHERE owner=? AND debate_id=? AND upload_id=?`,
    owner,
    id,
    handle,
  );
  ensure(row, 404, '업로드를 찾을 수 없습니다.');
  if (row.object_key && a.action === 'file_finish') return { file: debateFileInfo(row) };
  ensure(!row.object_key && row.created_at > stamp() - 3600, 409, '이미 완료했거나 만료된 업로드입니다.');
  const keys = debateChunks(row),
    length = (i) => Math.min(fileChunkSize, row.size - i * fileChunkSize);
  if (a.action === 'file_chunk') {
    const i = a.index;
    ensure(Number.isSafeInteger(i) && i >= 0 && i < keys.length);
    const bytes = libraryDecode(a.data, length(i));
    if ((await bucket.put(keys[i], bytes, { onlyIf: { etagDoesNotMatch: '*' } })) === null) {
      const old = await libraryBytes(bucket, keys[i]);
      ensure(
        old.length === bytes.length && bytes.every((b, k) => b === old[k]),
        409,
        '이미 받은 파일 조각과 내용이 다릅니다.',
      );
    }
    return { ok: true, index: i };
  }
  const bytes = new Uint8Array(row.size);
  for (let start = 0; start < keys.length; start += 4) {
    await Promise.all(
      keys.slice(start, start + 4).map(async (key, k) => {
        const part = await libraryBytes(bucket, key),
          i = start + k;
        ensure(part.length === length(i), 409, '파일 조각을 다시 확인하세요.');
        bytes.set(part, i * fileChunkSize);
      }),
    );
  }
  if ((await libraryDigest(bytes)) !== row.sha256) {
    // Discard corrupted parts so the owner can immediately retry the same source.
    const discarded = await first(
      env.DB,
      'DELETE FROM ieum_debate_file WHERE owner=? AND debate_id=? AND upload_id=? AND object_key IS NULL RETURNING file_id',
      owner,
      id,
      handle,
    );
    if (discarded) await libraryCleanup(bucket, keys);
    throw new Issue(409, '원본과 파일 검증 값이 다릅니다. 파일을 다시 올려 주세요.');
  }
  const { text, notice } = await extractFileText(row.name, bytes);
  // Concurrent finalizers never overwrite a winning object. Recheck the room
  // status, expiry, duplicate name and quota at the publication point.
  const key = 'debate/files/' + random();
  await bucket.put(key, bytes);
  const saved = await first(
    env.DB,
    `UPDATE ieum_debate_file SET object_key=?,extracted=?,notice=?,created_at=?
    WHERE owner=? AND debate_id=? AND upload_id=? AND object_key IS NULL AND created_at>?
    AND EXISTS (SELECT 1 FROM ieum_debate WHERE owner=? AND id=? AND ${debateFileActive})
    AND NOT EXISTS (SELECT 1 FROM ieum_debate_file WHERE owner=? AND debate_id=? AND name=? AND object_key IS NOT NULL)
    AND (SELECT count(*) FROM ieum_debate_file WHERE owner=? AND debate_id=? AND object_key IS NOT NULL)<20
    RETURNING ${debateFileFields}`,
    key,
    text || null,
    notice || null,
    stamp(),
    owner,
    id,
    handle,
    stamp() - 3600,
    owner,
    id,
    owner,
    id,
    row.name,
    owner,
    id,
  );
  if (!saved) {
    await libraryCleanup(bucket, [key]);
    throw new Issue(409, '토론 상태나 자료 목록이 바뀌었습니다. 새로고침해 확인하세요.');
  }
  await libraryCleanup(bucket, keys);
  return { file: debateFileInfo(saved) };
}
async function debateFileAction(env, user, d, a) {
  const { owner } = user,
    id = d.id;
  if (a.action === 'file_list') return { files: await debateFileList(env, owner, id) };
  if (!['file_read', 'file_text'].includes(a.action)) {
    if (user.role !== 'owner') throw permission();
    if (a.action === 'file_remove') {
      ensure(a.consent === true && Number.isSafeInteger(a.file_id) && a.file_id > 0);
      const bucket = libraryStorage(env);
      // Revoke access first, including in closed rooms, then purge stored bytes.
      const removed = await first(
        env.DB,
        `DELETE FROM ieum_debate_file WHERE owner=? AND debate_id=? AND file_id=?
        AND object_key IS NOT NULL RETURNING object_key`,
        owner,
        id,
        a.file_id,
      );
      ensure(removed, 404, '공유된 토론 자료가 없습니다.');
      await libraryCleanup(bucket, [removed.object_key]);
      return { removed: a.file_id };
    }
    ensure(
      ['open', 'paused', 'report'].includes(d.status),
      409,
      '종료된 토론에는 자료를 추가할 수 없습니다.',
    );
    if (a.action === 'file_begin') return debateFileBegin(env, owner, id, a);
    ensure(['file_chunk', 'file_finish'].includes(a.action));
    return debateFileTransfer(env, owner, id, a);
  }
  const preview = a.action === 'file_text',
    offset = a.offset ?? 0,
    limit = a.limit ?? (preview ? 12000 : fileChunkSize);
  ensure(
    Number.isSafeInteger(a.file_id) &&
      a.file_id > 0 &&
      Number.isSafeInteger(offset) &&
      offset >= 0 &&
      Number.isSafeInteger(limit) &&
      limit > 0 &&
      limit <= fileChunkSize,
  );
  const row = await first(
    env.DB,
    `SELECT ${debateFileFields},object_key${preview ? ',extracted' : ''} FROM ieum_debate_file
    WHERE owner=? AND debate_id=? AND file_id=? AND object_key IS NOT NULL`,
    owner,
    id,
    a.file_id,
  );
  ensure(row, 404, '공유된 토론 자료가 없습니다.');
  const file = debateFileInfo(row);
  if (preview) {
    const chars = Array.from(row.extracted || '');
    ensure(offset === 0 || offset < chars.length);
    const end = offset + Math.min(limit, 12000);
    return { file, text: chars.slice(offset, end).join(''), next_offset: end < chars.length ? end : null };
  }
  ensure(offset < file.size);
  const length = Math.min(limit, file.size - offset);
  const data = libraryBase64(await libraryBytes(libraryStorage(env), row.object_key, offset, length));
  return { file, data, next_offset: offset + length < file.size ? offset + length : null };
}
