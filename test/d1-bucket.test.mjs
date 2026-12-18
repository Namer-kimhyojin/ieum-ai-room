// D1 file store: the R2 subset the worker uses, on SQLite.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { compileFunction } from 'node:vm';

const source = (name) => readFileSync('worker/' + name, 'utf8');
const { d1Bucket } = compileFunction(
  source('index.js').split('const cookie =')[0] + '\n' + source('d1-bucket.js') + '\nreturn {d1Bucket};',
)();

function store(t, { batch = false, arrays = false } = {}) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const f of readdirSync('drizzle-files').filter((n) => n.endsWith('.sql')))
    sql.exec(readFileSync('drizzle-files/' + f, 'utf8'));
  let batches = 0;
  // arrays=true returns BLOBs as number arrays, as D1 may do.
  const shape = (row) =>
    arrays && row?.data instanceof Uint8Array ? { ...row, data: [...row.data] } : row;
  const db = {
    prepare(query) {
      const stmt = sql.prepare(query);
      return {
        bind: (...args) => ({
          first: () => shape(stmt.get(...args)),
          all: () => ({ results: stmt.all(...args).map(shape) }),
          run: () => stmt.run(...args),
        }),
      };
    },
    ...(batch
      ? {
          async batch(list) {
            batches++;
            sql.exec('BEGIN');
            try {
              const out = [];
              for (const s of list) out.push(await s.run());
              sql.exec('COMMIT');
              return out;
            } catch (e) {
              sql.exec('ROLLBACK');
              throw e;
            }
          },
        }
      : {}),
  };
  return { bucket: d1Bucket(db), sql, batches: () => batches };
}
const bytes = (n, seed = 1) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) % 251);

for (const mode of [{}, { batch: true }, { arrays: true }]) {
  test('D1 저장소 · 저장·읽기·범위·삭제 ' + JSON.stringify(mode), async (t) => {
    const { bucket, sql } = store(t, mode);
    const big = bytes(8 * 1024 * 1024, 7);
    const put = await bucket.put('a/big', big);
    assert.equal(put.size, big.length);
    assert.equal(sql.prepare('SELECT count(*) n FROM ieum_object_part').get().n, 16);
    const got = await bucket.get('a/big');
    assert.equal(got.size, big.length);
    assert.deepEqual(new Uint8Array(await got.arrayBuffer()), big);
    // A range that crosses a part boundary reads only the parts it needs.
    const offset = 512 * 1024 - 10,
      length = 196608;
    const part = await bucket.get('a/big', { range: { offset, length } });
    assert.deepEqual(new Uint8Array(await part.arrayBuffer()), big.slice(offset, offset + length));
    assert.equal((await bucket.head('a/big')).size, big.length);
    await bucket.put('a/text', '{"x":1}');
    assert.deepEqual(await (await bucket.get('a/text')).json(), { x: 1 });
    await bucket.put('a/empty', new Uint8Array(0));
    assert.equal((await (await bucket.get('a/empty')).arrayBuffer()).byteLength, 0);
    await bucket.delete(['a/big', 'a/text']);
    assert.equal(await bucket.get('a/big'), null);
    assert.equal(await bucket.head('a/text'), null);
    assert.ok(await bucket.get('a/empty'));
    await bucket.delete('a/empty');
    assert.equal(sql.prepare('SELECT count(*) n FROM ieum_object_part').get().n, 0);
    assert.equal(await bucket.get('missing'), null);
  });
}

test('D1 저장소 · 없을 때만 저장은 기존 파일을 덮지 않고 null을 돌려준다', async (t) => {
  const { bucket } = store(t);
  assert.ok(await bucket.put('k', bytes(10, 1), { onlyIf: { etagDoesNotMatch: '*' } }));
  assert.equal(await bucket.put('k', bytes(10, 2), { onlyIf: { etagDoesNotMatch: '*' } }), null);
  assert.deepEqual(new Uint8Array(await (await bucket.get('k')).arrayBuffer()), bytes(10, 1));
  // A plain put replaces the object and removes the previous parts.
  await bucket.put('k', bytes(700 * 1024, 3));
  assert.deepEqual(new Uint8Array(await (await bucket.get('k')).arrayBuffer()), bytes(700 * 1024, 3));
  await bucket.put('k', bytes(5, 4));
  assert.deepEqual(new Uint8Array(await (await bucket.get('k')).arrayBuffer()), bytes(5, 4));
});

test('D1 저장소 · 중단된 쓰기는 보이지 않고, 10분 뒤에는 새로 저장할 수 있다', async (t) => {
  const { bucket, sql } = store(t);
  const now = Math.floor(Date.now() / 1000);
  sql.prepare('INSERT INTO ieum_object(key,size,parts,token,created,committed) VALUES(?,?,?,?,?,0)')
    .run('half', 10, 1, 'old', now);
  assert.equal(await bucket.get('half'), null);
  assert.equal(await bucket.head('half'), null);
  // A fresh claim still blocks a create-only write.
  assert.equal(await bucket.put('half', bytes(3), { onlyIf: { etagDoesNotMatch: '*' } }), null);
  sql.prepare('UPDATE ieum_object SET created=? WHERE key=?').run(now - 601, 'half');
  assert.ok(await bucket.put('half', bytes(3), { onlyIf: { etagDoesNotMatch: '*' } }));
  assert.deepEqual(new Uint8Array(await (await bucket.get('half')).arrayBuffer()), bytes(3));
});

test('D1 저장소 · 큰 파일도 한 번에 3조각(1.5MiB) 이하로 나눠 보낸다', async (t) => {
  const { bucket, batches } = store(t, { batch: true });
  await bucket.put('big', bytes(8 * 1024 * 1024));
  assert.equal(batches(), Math.ceil(16 / 3));
});

test('파일 DB가 연결되면 R2 없이도 업로드 경로가 D1 저장소를 쓴다', async () => {
  const index = source('index.js');
  assert.match(index, /if\(!env\.BUCKET && env\.FILES\) env\.BUCKET=d1Bucket\(env\.FILES\);/);
  const wrangler = readFileSync('wrangler.toml', 'utf8');
  assert.match(wrangler, /binding = "FILES"[\s\S]*migrations_dir = "drizzle-files"/);
  assert.doesNotMatch(wrangler, /^\[\[r2_buckets\]\]/m);
});
