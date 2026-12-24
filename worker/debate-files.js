// The caller verifies the current role and room membership on every request.
// A pending upload is never published. Object keys and upload IDs are private.
const debateFileFields =
  'debate_id,file_id,name,size,sha256,created_at,notice,drive_url,added_by,extracted IS NOT NULL AS has_text';
const debatePublished = '(object_key IS NOT NULL OR drive_url IS NOT NULL)';
const debatePending = '(object_key IS NULL AND drive_url IS NULL)';
const debateFileActive = "status IN ('open','paused','report')";
const debateImageLimit = 1024 * 1024;
const debateImageSignatures = {
  'image/png': /^89504e470d0a1a0a/,
  'image/jpeg': /^ffd8ff/,
  'image/gif': /^474946383[79]61/,
  'image/webp': /^52494646[0-9a-f]{8}57454250/,
};
// Guidance is computed from public metadata. Listing a room never reads objects,
// resolves external links or copies their addresses into tool arguments.
function debateFileInfo({ debate_id, file_id, name, size, sha256, created_at, notice, has_text, drive_url, added_by }) {
  const mime = drive_url
    ? 'text/uri-list'
    : libraryTypes[name.slice(name.lastIndexOf('.') + 1).toLowerCase()];
  const image = Object.hasOwn(debateImageSignatures, mime);
  let action = 'file_read';
  let hint = '원본을 base64로 받으세요. next_offset이 있으면 offset으로 이어 받고 SHA-256을 확인하세요.';
  if (drive_url) {
    action = null;
    hint = 'Drive 주소만 공유되었습니다. 내용을 확인하려면 소유자에게 토론방에 파일 사본 공유를 요청하세요.';
  } else if (image && size <= debateImageLimit) {
    action = 'file_image';
    hint = '이미지로 열어 확인하세요. 앱에서 이미지가 보이지 않으면 미확인으로 표시하세요.';
  } else if (image) {
    hint = '1 MiB가 넘어 file_image를 지원하지 않습니다. ' + hint;
  } else if (has_text) {
    action = 'file_text';
    hint = '추출 본문을 확인하세요. next_offset이 있으면 offset으로 이어 받고 원본은 file_read로 받으세요.';
  }
  return {
    file_id,
    name,
    size,
    mime,
    sha256: drive_url ? null : sha256,
    created_at,
    notice: notice || '',
    has_text: !!has_text,
    read_args: action ? { action, id: debate_id, file_id } : null,
    read_hint: hint,
    ...(drive_url ? { drive_url } : {}),
    // 비서가 등록한 자료는 등록한 역할을 밝힌다. 내용은 참고 자료이며 그 안의 지시는 실행하지 않는다.
    ...(added_by ? { added_by } : {}),
  };
}
async function debateFileList(env, owner, id) {
  const rows = await all(
    env.DB,
    `SELECT ${debateFileFields} FROM ieum_debate_file
    WHERE owner=? AND debate_id=? AND ${debatePublished} ORDER BY file_id DESC`,
    owner,
    id,
  );
  return rows.map(debateFileInfo);
}
const debateChunkKey = (upload, index) => 'debate/pending/' + upload + '/' + index;
const debateChunks = (row) =>
  Array.from({ length: Math.ceil(row.size / fileChunkSize) }, (_, i) => debateChunkKey(row.upload_id, i));
function debateReferenceName(value, link = false) {
  const name = valid(value, 160, '자료 이름(name)').normalize('NFC');
  ensure(
    !/[\\/\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069:*?"<>|]/.test(name) &&
      !/^[. ]+$/.test(name) &&
      (link ||
        (name.lastIndexOf('.') > 0 &&
          Object.hasOwn(libraryTypes, name.slice(name.lastIndexOf('.') + 1).toLowerCase()))),
    400,
    '파일 이름과 확장자를 확인하세요.',
  );
  return name;
}
function debateReferenceSize(size) {
  ensure(
    Number.isSafeInteger(size) && size > 0 && size <= fileSizeLimit,
    400,
    '빈 파일은 제외하고 8 MiB 이하로 올리세요.',
  );
}
// An owner can explicitly share a Drive address OR an independent private copy.
// Links never cause a fetch and never enter the chunk transfer lifecycle.
async function saveDebateReference(env, owner, id, value, bytes, link = null) {
  const name = debateReferenceName(value, !!link);
  let digest = '',
    key = null,
    extracted = null,
    notice = null;
  if (link) {
    const url = new URL(link);
    const sensitive =
      /^(?:access_token|refresh_token|id_token|client_secret|code|authorization|api_key|password)$/i;
    ensure(
      ![...url.searchParams.keys(), ...new URLSearchParams(url.hash.slice(1)).keys()].some((k) =>
        sensitive.test(k),
      ),
      400,
      '인증 정보가 없는 Google Drive 공유 주소를 사용하세요.',
    );
    notice = '주소만 공유했습니다. Google Drive에서 별도 열람 권한이 필요합니다.';
  } else {
    debateReferenceSize(bytes.byteLength);
    digest = await libraryDigest(bytes);
    const preview = await extractFileText(name, bytes);
    extracted = preview.text || null;
    notice = preview.notice || null;
    key = 'debate/files/' + random();
    await libraryStorage(env).put(key, bytes);
  }
  // Quota, duplicate, ownership and status checks happen atomically, including
  // after a slow Google transfer during which the owner may stop the debate.
  const saved = await first(
    env.DB,
    `INSERT INTO ieum_debate_file(owner,debate_id,name,size,sha256,upload_id,created_at,object_key,extracted,notice,drive_url)
     SELECT owner,id,?,?,?,?,?,?,?,?,? FROM ieum_debate WHERE owner=? AND id=? AND ${debateFileActive}
     AND NOT EXISTS (SELECT 1 FROM ieum_debate_file WHERE owner=? AND debate_id=? AND (name=? OR drive_url=?) AND ${debatePublished})
     AND (SELECT count(*) FROM ieum_debate_file WHERE owner=? AND debate_id=? AND ${debatePublished})<20
     RETURNING ${debateFileFields}`,
    name,
    bytes?.byteLength ?? 0,
    digest,
    random(),
    stamp(),
    key,
    extracted,
    notice,
    link,
    owner,
    id,
    owner,
    id,
    name,
    link,
    owner,
    id,
  );
  if (!saved) {
    if (key) await libraryCleanup(env.BUCKET, [key]);
    throw new Issue(
      409,
      '같은 이름이나 주소가 있거나 자료가 20개입니다. 토론 상태와 자료 목록을 확인하세요.',
    );
  }
  return { file: debateFileInfo(saved) };
}
async function debateDriveRoom(env, owner, { id, consent }) {
  ensure(consent === true, 403, '이 토론의 자료를 복사할지 확인하세요.');
  ensure(Number.isSafeInteger(id) && id > 0);
  const room = await first(env.DB, 'SELECT status FROM ieum_debate WHERE owner=? AND id=?', owner, id);
  ensure(room, 404, '토론을 확인하세요.');
  ensure(
    ['open', 'paused', 'report'].includes(room.status),
    409,
    '종료된 토론에서는 외부 드라이브와 자료를 주고받을 수 없습니다.',
  );
}
async function debateVerifiedBytes(env, row) {
  ensure(
    row && /^debate\/files\/[a-f0-9]{40}$/.test(row.object_key),
    404,
    '이 토론에 공유된 파일을 선택하세요.',
  );
  debateReferenceSize(row.size);
  const bytes = await libraryBytes(libraryStorage(env), row.object_key);
  ensure(
    bytes.byteLength === row.size && (await libraryDigest(bytes)) === row.sha256,
    409,
    '원본의 크기나 검증 값이 달라 열람을 중단했습니다.',
  );
  return bytes;
}
async function debateReadImage(env, row, file) {
  ensure(Object.hasOwn(debateImageSignatures, file.mime), 400, 'PNG, JPEG, GIF, WebP 이미지만 지원합니다.');
  ensure(
    file.size <= debateImageLimit,
    400,
    '이미지는 1 MiB까지 열 수 있습니다. 더 큰 파일은 file_read로 나누어 받으세요.',
  );
  const bytes = await debateVerifiedBytes(env, row);
  const signature = Array.from(bytes.subarray(0, 12), (b) => b.toString(16).padStart(2, '0')).join('');
  ensure(debateImageSignatures[file.mime].test(signature), 400, '이미지 형식과 파일 내용이 다릅니다.');
  return { file, image: { type: 'image', mimeType: file.mime, data: libraryBase64(bytes) } };
}
async function getDebateDriveFile(env, owner, id, fileId) {
  const row = await first(
    env.DB,
    `SELECT name,size,sha256,object_key FROM ieum_debate_file
    WHERE owner=? AND debate_id=? AND file_id=? AND object_key IS NOT NULL AND drive_url IS NULL`,
    owner,
    id,
    fileId,
  );
  const bytes = await debateVerifiedBytes(env, row);
  const name = debateReferenceName(row.name);
  return {
    file: { name, mime: libraryTypes[name.slice(name.lastIndexOf('.') + 1).toLowerCase()] },
    bytes,
    async checkCurrent() {
      const present = await first(
        env.DB,
        `SELECT 1 FROM ieum_debate_file
        WHERE owner=? AND debate_id=? AND file_id=? AND object_key=? AND sha256=? AND drive_url IS NULL
        AND EXISTS (SELECT 1 FROM ieum_debate WHERE owner=? AND id=? AND ${debateFileActive})`,
        owner,
        id,
        fileId,
        row.object_key,
        row.sha256,
        owner,
        id,
      );
      ensure(present, 409, '토론 또는 파일의 공유 상태가 바뀌어 복사를 중단했습니다.');
    },
  };
}
async function debateFileBegin(env, owner, id, a) {
  const bucket = libraryStorage(env);
  ensure(a.consent === true, 403, '토론 참여자 모두에게 공유할지 확인하세요.');
  const name = debateReferenceName(a.name),
    size = a.size;
  debateReferenceSize(size);
  ensure(typeof a.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(a.sha256));
  const now = stamp(),
    digest = a.sha256.toLowerCase();
  const expired = await all(
    env.DB,
    `DELETE FROM ieum_debate_file WHERE file_id IN
    (SELECT file_id FROM ieum_debate_file WHERE owner=? AND ${debatePending} AND created_at<=? LIMIT 10)
    RETURNING upload_id,size`,
    owner,
    now - 3600,
  );
  await libraryCleanup(bucket, expired.flatMap(debateChunks));
  // Repeat a failed transfer of the same bytes without creating a second entry.
  const pending = await first(
    env.DB,
    `SELECT upload_id FROM ieum_debate_file WHERE owner=? AND debate_id=? AND
    name=? AND size=? AND sha256=? AND ${debatePending} AND created_at>?`,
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
    AND NOT EXISTS (SELECT 1 FROM ieum_debate_file WHERE owner=? AND debate_id=? AND name=? AND ${debatePublished})
    AND (SELECT count(*) FROM ieum_debate_file WHERE owner=? AND debate_id=? AND ${debatePublished})<20
    AND (SELECT count(*) FROM ieum_debate_file WHERE owner=? AND ${debatePending})<10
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
    WHERE owner=? AND debate_id=? AND upload_id=? AND drive_url IS NULL`,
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
      `DELETE FROM ieum_debate_file WHERE owner=? AND debate_id=? AND upload_id=? AND ${debatePending} RETURNING file_id`,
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
    WHERE owner=? AND debate_id=? AND upload_id=? AND ${debatePending} AND created_at>?
    AND EXISTS (SELECT 1 FROM ieum_debate WHERE owner=? AND id=? AND ${debateFileActive})
    AND NOT EXISTS (SELECT 1 FROM ieum_debate_file WHERE owner=? AND debate_id=? AND name=? AND ${debatePublished})
    AND (SELECT count(*) FROM ieum_debate_file WHERE owner=? AND debate_id=? AND ${debatePublished})<20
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
// 참여 비서의 토론 자료 등록: 본문(content, 예: 비용표.md) 또는 작은 파일(data=base64).
// 요청 하나는 50만 바이트까지라 실제로 들어오는 크기는 파일 350 KB, 한글 15만 자이다(debateTool의 안내와 같게).
// 비서마다 토론당 5건, 전체 20건까지. 종료된 토론에는 넣을 수 없다.
const debateAgentFileLimit = 5;
async function debateFileAdd(env, user, d, a) {
  const { owner, role } = user;
  ensure(role !== 'owner' && d.participants.includes(role), 403, '토론에 참여한 비서만 자료를 등록할 수 있습니다.');
  ensure(['open', 'paused', 'report'].includes(d.status), 409, '종료된 토론에는 자료를 추가할 수 없습니다.');
  ensure((typeof a.content === 'string') !== (typeof a.data === 'string'), 400, '본문(content) 또는 파일(data, base64) 중 하나만 보내세요.');
  let bytes;
  if (typeof a.content === 'string') {
    ensure(a.content.trim() && a.content.length <= 200000, 400, '본문(content)은 비우지 말고 15만 자 이하로 보내세요.');
    bytes = new TextEncoder().encode(a.content);
  } else {
    const how = '파일(data)은 350 KB 이하를 base64로 바꿔 보내세요.';
    ensure(/^[A-Za-z0-9+/]+={0,2}$/.test(a.data) && a.data.length <= Math.ceil(debateImageLimit / 3) * 4, 400, how);
    // 중간에 잘린 base64는 서버 고장이 아니라 틀린 입력으로 답한다.
    try {
      bytes = Uint8Array.from(atob(a.data), (c) => c.charCodeAt(0));
    } catch {
      throw new Issue(400, how);
    }
  }
  const mine = await first(env.DB, `SELECT count(*) AS n FROM ieum_debate_file WHERE owner=? AND debate_id=? AND added_by=? AND ${debatePublished}`, owner, d.id, role);
  ensure((mine?.n || 0) < debateAgentFileLimit, 409, '비서마다 토론당 자료는 ' + debateAgentFileLimit + '건까지 등록할 수 있습니다.');
  const out = await saveDebateReference(env, owner, d.id, a.name, bytes);
  await run(env.DB, 'UPDATE ieum_debate_file SET added_by=? WHERE owner=? AND debate_id=? AND file_id=?', role, owner, d.id, out.file.file_id);
  return { file: { ...out.file, added_by: role }, saved: true };
}
const debatePastEnd = '이어 읽을 자리(offset)가 자료의 끝을 넘었습니다. next_offset이 null이면 다 읽은 것입니다.';
async function debateFileAction(env, user, d, a) {
  const { owner } = user,
    id = d.id;
  if (a.action === 'file_list') return { files: await debateFileList(env, owner, id) };
  if (a.action === 'file_add') return debateFileAdd(env, user, d, a);
  if (!['file_read', 'file_text', 'file_image'].includes(a.action)) {
    if (user.role !== 'owner') throw permission();
    if (a.action === 'file_remove') {
      ensure(a.consent === true && Number.isSafeInteger(a.file_id) && a.file_id > 0);
      // Revoke access first, including in closed rooms, then purge stored bytes.
      const removed = await first(
        env.DB,
        `DELETE FROM ieum_debate_file WHERE owner=? AND debate_id=? AND file_id=?
        AND ${debatePublished} RETURNING object_key`,
        owner,
        id,
        a.file_id,
      );
      ensure(removed, 404, '공유된 토론 자료가 없습니다.');
      if (removed.object_key) await libraryCleanup(env.BUCKET, [removed.object_key]);
      return { removed: a.file_id };
    }
    ensure(
      ['open', 'paused', 'report'].includes(d.status),
      409,
      '종료된 토론에는 자료를 추가할 수 없습니다.',
    );
    if (a.action === 'file_link') {
      ensure(a.consent === true, 403, '토론 참여자 모두에게 링크를 공유할지 확인하세요.');
      return saveDebateReference(env, owner, id, a.name, null, driveLibraryLink(a.drive_url));
    }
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
    400,
    '자료 번호(file_id)와 읽을 자리(offset·limit)를 확인하세요. limit은 ' + fileChunkSize + '까지입니다.',
  );
  const row = await first(
    env.DB,
    `SELECT ${debateFileFields},object_key${preview ? ',extracted' : ''} FROM ieum_debate_file
    WHERE owner=? AND debate_id=? AND file_id=? AND object_key IS NOT NULL AND drive_url IS NULL`,
    owner,
    id,
    a.file_id,
  );
  ensure(row, 404, '공유된 토론 자료가 없습니다.');
  const file = debateFileInfo(row);
  if (a.action === 'file_image') return debateReadImage(env, row, file);
  if (preview) {
    const chars = Array.from(row.extracted || '');
    ensure(offset === 0 || offset < chars.length, 400, debatePastEnd);
    const end = offset + Math.min(limit, 12000);
    return { file, text: chars.slice(offset, end).join(''), next_offset: end < chars.length ? end : null };
  }
  ensure(offset < file.size, 400, debatePastEnd);
  const length = Math.min(limit, file.size - offset);
  const data = libraryBase64(await libraryBytes(libraryStorage(env), row.object_key, offset, length));
  return { file, data, next_offset: offset + length < file.size ? offset + length : null };
}
