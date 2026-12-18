// File storage on D1 for deployments without R2 (binding FILES).
// Implements only the R2 subset this worker uses: get (with range), head,
// put (with onlyIf.etagDoesNotMatch='*'), delete (one key or many).
// Objects are split into BLOB parts so each row stays under D1's 2 MB row limit.
// A put claims the object row with a fresh token (committed=0), writes the parts
// in small batches, then commits. Readers only see committed objects, so a
// partial or interrupted write is never served. A stale claim (10 minutes) can be
// taken over, so an interrupted create-only write does not block the key forever.
const d1PartSize = 512 * 1024;
const d1PartsPerBatch = 3;
const d1StaleClaim = 600;
const d1Bytes = (v) => {
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  if (Array.isArray(v)) return Uint8Array.from(v); // D1 may return BLOBs as number arrays
  if (typeof v === 'string') return new TextEncoder().encode(v);
  if (v == null) return new Uint8Array(0);
  throw new TypeError('Unsupported file body');
};
async function d1Body(value) {
  if (value && typeof value.arrayBuffer === 'function' && !(value instanceof ArrayBuffer))
    return new Uint8Array(await value.arrayBuffer());
  if (value && typeof value.getReader === 'function') return new Uint8Array(await new Response(value).arrayBuffer());
  return d1Bytes(value);
}
function d1Object(key, row, read) {
  return {
    key,
    size: row.size,
    etag: row.token,
    httpEtag: '"' + row.token + '"',
    uploaded: new Date(row.created * 1000),
    async arrayBuffer() {
      const b = await read();
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    },
    async bytes() {
      return read();
    },
    async text() {
      return new TextDecoder().decode(await read());
    },
    async json() {
      return JSON.parse(await this.text());
    },
  };
}
async function d1Batch(db, statements) {
  if (typeof db.batch === 'function') return db.batch(statements);
  const out = [];
  for (const s of statements) out.push(await s.run());
  return out;
}
function d1Bucket(db) {
  const meta = (key) =>
    first(db, 'SELECT size,parts,token,created FROM ieum_object WHERE key=? AND committed=1', key);
  async function readParts(key, row, from, to) {
    const rows = await all(
      db,
      'SELECT part,data FROM ieum_object_part WHERE key=? AND token=? AND part>=? AND part<=? ORDER BY part',
      key,
      row.token,
      from,
      to,
    );
    if (rows.length !== to - from + 1) throw new Error('File parts are missing');
    const chunks = rows.map((r, i) => {
      if (r.part !== from + i) throw new Error('File parts are out of order');
      return d1Bytes(r.data);
    });
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const out = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  }
  return {
    async head(key) {
      const row = await meta(key);
      return row ? d1Object(key, row, () => readParts(key, row, 0, row.parts - 1)) : null;
    },
    async get(key, options) {
      const row = await meta(key);
      if (!row) return null;
      const range = options?.range;
      if (range && Number.isSafeInteger(range.offset) && range.offset >= 0) {
        const offset = Math.min(range.offset, row.size);
        const length = Math.min(Number.isSafeInteger(range.length) ? range.length : row.size, row.size - offset);
        const object = d1Object(key, row, async () => {
          if (!length) return new Uint8Array(0);
          const from = Math.floor(offset / d1PartSize),
            to = Math.floor((offset + length - 1) / d1PartSize);
          const bytes = await readParts(key, row, from, to);
          const start = offset - from * d1PartSize;
          return bytes.slice(start, start + length);
        });
        object.range = { offset, length };
        return object;
      }
      return d1Object(key, row, async () => {
        if (!row.size) return new Uint8Array(0);
        const bytes = await readParts(key, row, 0, row.parts - 1);
        if (bytes.length !== row.size) throw new Error('File size does not match');
        return bytes;
      });
    },
    async put(key, value, options) {
      const bytes = await d1Body(value);
      const parts = Math.max(1, Math.ceil(bytes.length / d1PartSize));
      const token = random();
      const created = stamp();
      const createOnly = options?.onlyIf?.etagDoesNotMatch === '*';
      // Claim the key. Create-only may take over only an uncommitted, stale claim.
      await run(
        db,
        'INSERT INTO ieum_object(key,size,parts,token,created,committed) VALUES(?,?,?,?,?,0) ' +
          'ON CONFLICT(key) DO UPDATE SET size=excluded.size,parts=excluded.parts,token=excluded.token,' +
          'created=excluded.created,committed=0' +
          (createOnly ? ' WHERE ieum_object.committed=0 AND ieum_object.created<?' : ''),
        ...[key, bytes.length, parts, token, created],
        ...(createOnly ? [created - d1StaleClaim] : []),
      );
      const owns = async () =>
        (await first(db, 'SELECT token FROM ieum_object WHERE key=?', key))?.token === token;
      if (!(await owns())) {
        if (createOnly) return null;
        throw new Error('File was replaced concurrently');
      }
      await run(db, 'DELETE FROM ieum_object_part WHERE key=? AND token<>?', key, token);
      for (let i = 0; i < parts; i += d1PartsPerBatch) {
        const statements = [];
        for (let j = i; j < Math.min(parts, i + d1PartsPerBatch); j++)
          statements.push(
            q(db,
              'INSERT OR REPLACE INTO ieum_object_part(key,part,token,data) SELECT ?,?,?,? ' +
                'WHERE EXISTS(SELECT 1 FROM ieum_object WHERE key=? AND token=?)',
              key, j, token, bytes.slice(j * d1PartSize, (j + 1) * d1PartSize), key, token),
          );
        await d1Batch(db, statements);
      }
      const done = await first(
        db,
        'UPDATE ieum_object SET committed=1 WHERE key=? AND token=? AND committed=0 AND ' +
          '(SELECT count(*) FROM ieum_object_part WHERE key=? AND token=?)=? RETURNING size,parts,token,created',
        key, token, key, token, parts,
      );
      if (!done) {
        if (createOnly) return null;
        throw new Error('File was replaced concurrently');
      }
      return d1Object(key, done, () => Promise.resolve(bytes));
    },
    async delete(keys) {
      const list = (Array.isArray(keys) ? keys : [keys]).filter((k) => typeof k === 'string');
      if (!list.length) return;
      const statements = [];
      for (const key of list)
        statements.push(
          q(db, 'DELETE FROM ieum_object_part WHERE key=?', key),
          q(db, 'DELETE FROM ieum_object WHERE key=?', key),
        );
      await d1Batch(db, statements);
    },
  };
}
