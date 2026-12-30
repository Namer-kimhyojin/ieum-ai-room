// 저장소 사용량 세기. Cloudflare D1 무료 요금은 하루에 읽는 줄 수가 정해져 있고(500만 줄), 넘으면 협업실이 통째로 멈춘다.
// 서버가 읽고 쓴 줄 수를 스스로 세어 하루치 표(ieum_storage_day)에 적고, 소유자 화면에 한도의 몇 %인지 알려 준다.
// 예) 오늘 410만 줄을 읽음 → 82% → 절약 모드(읽기만 하는 조회는 자동 진행을 돌리지 않고, 화면은 5분에 한 번만 읽음)
// 세는 값은 이 서버를 거친 것만이라 Cloudflare가 세는 값보다 조금 적을 수 있다(어림값).
const storageMeters = new WeakMap(); // 원래 저장소 → 아직 적지 않은 { reads, writes, queries }
const meteredDbs = new WeakMap(); // 원래 저장소 → 세는 저장소(같은 것을 다시 쓰므로 30초 기억(memo)도 이어진다)
const pumpMarks = new WeakMap(); // 원래 저장소 → 소유자별 마지막 자동 진행 { at, gen }
const meterRaw = Symbol('raw');
const storageDay = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10); // UTC 날짜. 한도가 UTC 0시(한국 09시)에 풀린다
const storageResets = '오전 9시(한국 시각)';
function storageMeter(home) {
  let m = storageMeters.get(home);
  if (!m) storageMeters.set(home, (m = { reads: 0, writes: 0, queries: 0, flushed: Date.now(), hold: 0 }));
  return m;
}
// home: 적어 둘 저장소. 파일 저장소(FILES)가 읽은 것도 같은 계정 한도에 들어가므로 본 저장소 쪽에 함께 센다.
function meterDb(raw, home = raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.prepare !== 'function') return raw;
  if (raw[meterRaw]) return raw;
  const had = meteredDbs.get(raw);
  if (had) return had;
  const meter = storageMeter(home);
  const note = (r) => {
    meter.queries++;
    const m = r?.meta;
    if (m) {
      meter.reads += Number(m.rows_read) || 0;
      meter.writes += Number(m.rows_written) || 0;
    }
    return r;
  };
  // 원래 문장이 가진 동작만 감싼다. 시험용 저장소처럼 all()이 없는 것도 있어, 없는 동작을 지어내지 않는다.
  const wrap = (s) => {
    if (!s || typeof s !== 'object') return s;
    const has = (k) => typeof s[k] === 'function';
    const w = { [meterRaw]: s };
    if (has('bind')) w.bind = (...a) => wrap(s.bind(...a));
    if (has('all')) w.all = async (...a) => note(await s.all(...a));
    if (has('run')) w.run = async (...a) => note(await s.run(...a));
    if (has('raw')) w.raw = (...a) => s.raw(...a);
    // first()는 읽은 줄 수를 알려 주지 않아 all()로 읽고 첫 줄만 돌려준다(읽는 양은 같다). all()이 없으면 그대로 부른다.
    if (has('first'))
      w.first = has('all')
        ? async (column) => {
            const row = note(await s.all())?.results?.[0];
            return row === undefined ? null : column ? (row[column] ?? null) : row;
          }
        : (...a) => s.first(...a);
    return w;
  };
  const out = {
    [meterRaw]: raw,
    prepare: (text) => wrap(raw.prepare(text)),
  };
  // 묶음 실행이 없는 저장소(시험용 등)는 그대로 없는 것으로 둔다. 부르는 쪽이 있는지 보고 하나씩 실행한다(worker/d1-bucket.js).
  if (typeof raw.batch === 'function')
    out.batch = async (list) => {
      const done = await raw.batch(list.map((s) => s?.[meterRaw] ?? s));
      for (const r of done || []) note(r);
      return done;
    };
  meteredDbs.set(raw, out);
  return out;
}
const storageRaw = (db) => db?.[meterRaw] ?? db;
// 많이 읽었거나(2만 줄) 10분이 지났으면 하루치 표에 더한다. 요청마다 쓰지 않는다(쓰기에도 하루 한도가 있다).
// 지금 적을 때인지. 적을 것이 없는 요청은 뒤에 남기는 일(waitUntil)을 만들지 않는다.
function storageFlushDue(db, force, now = Date.now()) {
  const m = storageMeters.get(storageRaw(db));
  if (!m || (!m.reads && !m.writes) || now < m.hold) return false;
  return !!force || m.reads >= 20000 || now - m.flushed >= 600000;
}
async function storageFlush(db, force) {
  const raw = storageRaw(db),
    m = raw && storageMeters.get(raw),
    now = Date.now();
  if (!storageFlushDue(db, force, now)) return;
  const { reads, writes, queries } = m;
  m.reads = m.writes = m.queries = 0;
  m.flushed = now;
  try {
    await raw
      .prepare(
        `INSERT INTO ieum_storage_day(day,reads,writes,queries) VALUES(?,?,?,?)
         ON CONFLICT(day) DO UPDATE SET reads=reads+excluded.reads,writes=writes+excluded.writes,queries=queries+excluded.queries`,
      )
      .bind(storageDay(now), reads, writes, queries)
      .run();
    dbWrites++; // 30초 기억해 둔 사용량을 새로 읽게 한다
  } catch {
    // 표가 아직 없거나(업데이트 전) 저장소가 쉬는 중이면 들고 있다가 10분 뒤에 다시 적는다
    m.reads += reads;
    m.writes += writes;
    m.queries += queries;
    m.hold = now + 600000;
  }
}
// 하루 읽기 한도. 설치한 사람이 IEUM_DB_READ_LIMIT로 바꿀 수 있다(유료 요금이면 0 = 한도 없음).
// ChatGPT Sites 설치는 한도를 알 수 없어 몇 %인지 말하지 않는다.
function storageLimit(env) {
  const v = env?.IEUM_DB_READ_LIMIT;
  if (v !== undefined && v !== null && v !== '') return Math.max(0, Math.floor(Number(v)) || 0);
  return authMode === 'sites' ? 0 : 5000000;
}
// 소유자 화면에 보일 사용량. 예) { reads: 4100000, limit: 5000000, percent: 82, saving: true, resets: '오전 9시(한국 시각)', beat: { at, note } }
async function storageView(env) {
  const db = env.DB,
    m = storageMeters.get(storageRaw(db)),
    limit = storageLimit(env);
  let row = null;
  try {
    row = (
      await memoAll(
        db,
        `SELECT (SELECT reads FROM ieum_storage_day WHERE day=?1) AS reads,(SELECT writes FROM ieum_storage_day WHERE day=?1) AS writes,
          (SELECT at FROM ieum_beat WHERE name='cron') AS beat_at,(SELECT note FROM ieum_beat WHERE name='cron') AS beat_note`,
        storageDay(),
      )
    )[0];
  } catch {
    row = null; // 표가 아직 없으면(업데이트 전) 방금 센 것만 알려 준다
  }
  const reads = (row?.reads || 0) + (m?.reads || 0),
    writes = (row?.writes || 0) + (m?.writes || 0);
  return {
    reads,
    writes,
    limit,
    percent: limit ? Math.min(999, Math.floor((reads * 100) / limit)) : null,
    saving: !!limit && reads >= limit * 0.8,
    resets: storageResets,
    beat: row?.beat_at ? { at: row.beat_at, note: row.beat_note ?? null } : null,
  };
}
// 읽기만 하는 조회(화면이 주기적으로 묻는 것)가 자동 진행을 돌려도 되는지.
// 이 서버에서 그사이 쓴 것이 없고 1분이 안 지났으면 돌리지 않는다. 절약 모드에서는 5분 점검에 맡긴다.
// 예) 작업실을 열어 둔 채 20초마다 물어도 자동 진행은 1분에 한 번 · 업무를 새로 만들면 바로 다시
// 읽기만 한 조회가 자동 진행을 다시 돌리기까지 쉬는 시간. IEUM_PUMP_QUIET(초)로 바꿀 수 있다(0 = 조회마다 돌림).
function pumpQuiet(env) {
  const v = env?.IEUM_PUMP_QUIET;
  const n = v === undefined || v === null || v === '' ? 60 : Number(v);
  return Number.isFinite(n) && n >= 0 ? n * 1000 : 60000;
}
async function pumpDue(env, owner) {
  const mark = pumpMarks.get(storageRaw(env.DB))?.get(owner);
  if (mark && mark.gen === dbWrites && Date.now() - mark.at < pumpQuiet(env)) return false;
  try {
    if ((await storageView(env)).saving) return false;
  } catch {
    return true;
  }
  return true;
}
function pumpDone(env, owner) {
  const raw = storageRaw(env.DB);
  if (!raw || typeof raw !== 'object') return;
  let box = pumpMarks.get(raw);
  if (!box) pumpMarks.set(raw, (box = new Map()));
  if (box.size > 500) box.clear();
  box.set(owner, { at: Date.now(), gen: dbWrites });
}
// 5분 점검이 마지막으로 돈 때와 건너뛴 걸음 수. 예) note 'skipped:2' · 저장소가 쉬는 중이면 'storage_limit'
async function beatMark(db, skipped, limited) {
  const raw = storageRaw(db);
  if (!raw) return;
  try {
    await raw
      .prepare(`INSERT INTO ieum_beat(name,at,note) VALUES('cron',?,?) ON CONFLICT(name) DO UPDATE SET at=excluded.at,note=excluded.note`)
      .bind(stamp(), limited ? 'storage_limit' : skipped ? 'skipped:' + skipped : null)
      .run();
    dbWrites++;
  } catch {
    console.warn('Scheduled beat not recorded');
  }
}

