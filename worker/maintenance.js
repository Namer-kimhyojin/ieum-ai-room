// 데이터베이스 업데이트 누락 감지: 이 빌드에 묶인 마이그레이션 목록(dbMigrations)과 D1의 적용 기록(d1_migrations)을 비교한다.
// 예: 1.14.0을 배포했지만 0045_push_usage를 적용하지 않았으면 협업실 상단에 적용 명령을 띄운다.
// 적용 기록 표가 없으면(ChatGPT Sites, 시험용 DB) 판단하지 않는다. 10분 동안 결과를 재사용한다.
let dbPendingCache = null;
async function pendingMigrations(db) {
  const now = Date.now();
  if (dbPendingCache && dbPendingCache.db === db && now - dbPendingCache.at < 600000) return dbPendingCache.list;
  let list = [];
  try {
    const done = new Set((await all(db, 'SELECT name FROM d1_migrations')).map((r) => r.name));
    list = dbMigrations.filter((n) => !done.has(n));
  } catch {
    list = [];
  }
  dbPendingCache = { db, at: now, list };
  return list;
}
