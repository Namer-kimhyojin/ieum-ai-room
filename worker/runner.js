// 비서별 자동 실행 방식: 앱(app) · 서버(server) · PC 연결 도구(pc) 중 하나만. 고르지 않은 방식은 쉰다.
// - app: 앱의 예약 작업·승인된 브라우저 조회. 시각은 앱이 정한다(서버가 바꿀 수 없음).
// - server: 듀엣은 Claude 루틴 호출, 닷츠는 Workers AI 클라우드 실행. 다른 비서는 서버가 대신할 수 없다.
// - pc: ieum-connect가 조회·실행. 간격은 이 표의 값 하나를 협업실과 PC 창이 같이 쓴다.
// 행이 없으면 아직 고르지 않은 것: 예전처럼 모든 방식을 허용하고 화면이 겹침을 알려 준다.
// 예) 듀엣을 pc로 고름 → 서버는 루틴을 부르지 않고, PC만 정한 간격마다 확인한다.
// pc로 골랐어도 그 비서의 살아 있는 PC 조회 키(pc_live)가 없으면 맡은 PC가 없는 것이라 앱과 서버가 쉬지 않는다.
const runnerRoles = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
const runnerKinds = ['app', 'server', 'pc'];
const runnerPcIntervals = [60, 180, 300, 600, 900, 1800, 3600, 10800];
// 듀엣 0: 정기 점검 없이 새 요청이 생길 때만 부름
const runnerServerIntervals = { duet: [0, 900, 1800, 3600], dots: [300, 600, 1800, 3600] };
const runnerWho = { app: '앱 예약이', server: '서버가', pc: 'PC 연결 도구가' };
const runnerBy = { app: '앱 예약으로', server: '서버 자동 실행으로', pc: 'PC 연결 도구로' };
const runnerPcDefault = (role) => (role === 'dots' ? 3600 : 300);
// 잠자는 연결(worker/line.js)이 붙어 있을 때의 확인 간격과, 그 표시를 믿는 시간(간격 + 2분)
const lineFallback = 1800;
const lineTrust = lineFallback + 120;
// PC 목록이 아니라 키로 본다: 상태를 보고하지 않는 옛 PC도 조회하고 있을 수 있다. 앱 키를 PC에 직접 넣은 경우는 PC가 그 키로 보고하거나 조회한 적이 있으면 PC로 본다.
const runnerColumns = () => {
  const alive = `p.owner=r.owner AND p.role=r.role AND ${keyUsed}>${stamp() - linkIdle}`;
  return `role,runner,pc_interval,server_interval,(EXISTS(SELECT 1 FROM ieum_rest_poll p WHERE ${alive})
    OR EXISTS(SELECT 1 FROM ieum_role_key p WHERE ${alive} AND kind='rest' AND retired_at IS NULL AND ${pcMade('p')})) AS pc_live,
    (EXISTS(SELECT 1 FROM ieum_rest_poll p WHERE p.owner=r.owner AND p.role=r.role AND p.line>${stamp() - lineTrust})
    OR EXISTS(SELECT 1 FROM ieum_role_key p WHERE p.owner=r.owner AND p.role=r.role AND kind='rest' AND retired_at IS NULL AND p.line>${stamp() - lineTrust})) AS pc_line`;
};
const runnerRows = (db, owner) => all(db, `SELECT ${runnerColumns()} FROM ieum_role_runner r WHERE owner=?`, owner);
const runnerRow = (db, owner, role) => first(db, `SELECT ${runnerColumns()} FROM ieum_role_runner r WHERE owner=? AND role=?`, owner, role);
const runnerRests = (row, kind) => !!row?.runner && row.runner !== kind && (row.runner !== 'pc' || !!row.pc_live);
// REST 조회를 보낸 쪽: PC 연결 도구는 User-Agent로 자신을 밝힌다. 그 밖은 앱 예약.
const runnerOf = (req) => (/^ieum-connect\//.test(req.headers.get('user-agent') || '') ? 'pc' : 'app');
async function runnerSave(db, owner, role, set) {
  const has = (k) => Number(Object.hasOwn(set, k));
  await run(db, `INSERT INTO ieum_role_runner(owner,role,runner,pc_interval,server_interval,updated) VALUES(?,?,?,?,?,?)
    ON CONFLICT(owner,role) DO UPDATE SET runner=CASE WHEN ? THEN excluded.runner ELSE runner END,
    pc_interval=CASE WHEN ? THEN excluded.pc_interval ELSE pc_interval END,
    server_interval=CASE WHEN ? THEN excluded.server_interval ELSE server_interval END,updated=excluded.updated`,
  owner, role, set.runner ?? null, set.pc_interval ?? null, set.server_interval ?? null, stamp(),
  has('runner'), has('pc_interval'), has('server_interval'));
}
// PC에 알려 주는 값: 누가 맡는지와 PC 조회 간격(사용자가 정했을 때만)
function runnerForPc(rows) {
  return Object.fromEntries(runnerRoles.map((role) => {
    const row = rows.find((r) => r.role === role);
    return [role, { runner: row?.runner ?? null, interval: row?.pc_interval ?? null }];
  }));
}
// 역할마다 고를 수 있는 방식. 서버를 못 쓰면 이유를 함께 준다.
function runnerServerWhy(env, role, routine) {
  if (role === 'duet') return routine ? null : 'Claude 루틴을 먼저 등록하세요';
  if (role === 'dots') return env.AI ? null : 'Workers AI 연결이 없습니다';
  return '서버가 이 앱을 대신 실행할 수 없습니다';
}
function runnerView(env, rows, routine, duetCheck) {
  return Object.fromEntries(runnerRoles.map((role) => {
    const row = rows.find((r) => r.role === role);
    const why = runnerServerWhy(env, role, routine);
    return [role, {
      runner: row?.runner ?? null,
      // PC로 골랐을 때만: 맡은 PC가 있는가. 없으면 그동안 앱과 서버가 일을 받는다.
      ...(row?.runner === 'pc' ? { pc_ready: !!row.pc_live } : {}),
      // 잠자는 연결이 붙어 있는가: 일이 생기면 바로 알리고, 30분마다만 확인한다
      pc_line: row?.runner === 'pc' && !!row.pc_line,
      server: why ? { ok: false, why } : { ok: true },
      pc_interval: row?.pc_interval ?? runnerPcDefault(role),
      pc_intervals: runnerPcIntervals,
      ...(runnerServerIntervals[role]
        ? {
            server_interval: role === 'duet' && !duetCheck ? 0 : row?.server_interval || (role === 'duet' ? 900 : 300),
            server_intervals: runnerServerIntervals[role],
          }
        : {}),
    }];
  }));
}
// 소유자 API: runnerset {role, runner?, pc_interval?, server_interval?}
async function runnerSet(env, owner, data) {
  const db = env.DB;
  const keys = Object.keys(data);
  ensure(keys.length >= 2 && keys.every((k) => ['role', 'runner', 'pc_interval', 'server_interval'].includes(k)), 400, '요청 형식을 확인하세요.');
  const { role } = data;
  ensure(runnerRoles.includes(role), 400, '역할을 확인하세요. 예: duet, dots');
  const set = {};
  if (Object.hasOwn(data, 'runner')) {
    ensure(runnerKinds.includes(data.runner), 400, '실행 방식을 확인하세요. 예: app, server, pc');
    if (data.runner === 'server') {
      const why = runnerServerWhy(env, role, role === 'duet' && (await autorunDuetRoutine(env, owner)));
      ensure(!why, 409, (roleNames[role] || role) + ' · ' + why + '. 다른 방식을 고르세요.');
    }
    set.runner = data.runner;
  }
  if (Object.hasOwn(data, 'pc_interval')) {
    ensure(runnerPcIntervals.includes(data.pc_interval), 400, 'PC 조회 간격을 확인하세요. 예: 300(5분)');
    set.pc_interval = data.pc_interval;
  }
  if (Object.hasOwn(data, 'server_interval')) {
    ensure((runnerServerIntervals[role] || []).includes(data.server_interval), 400, '서버 확인 간격을 확인하세요.');
    if (data.server_interval) set.server_interval = data.server_interval;
  }
  if (Object.keys(set).length) await runnerSave(db, owner, role, set);
  if (set.runner === 'pc') await lineWake(env, owner, [role]); // 쉬던 PC가 30분을 기다리지 않게
  if (role === 'duet' && Object.hasOwn(data, 'server_interval')) await runnerDuetCheck(db, owner, data.server_interval > 0);
  if (role === 'dots' && set.runner && set.runner !== 'pc') await runnerDotsCloud(db, owner, set.runner === 'server');
}
// 듀엣 정기 점검 켜기·끄기(ieum_autorun). 새 요청 때의 즉시 호출은 실행 방식만 따른다.
const runnerDuetCheck = (db, owner, on) => run(db, `INSERT INTO ieum_autorun(owner,role,enabled,updated) VALUES(?,'duet',?,?)
  ON CONFLICT(owner,role) DO UPDATE SET enabled=excluded.enabled,updated=excluded.updated`, owner, Number(on), stamp());
// 닷츠 클라우드 스위치는 실행 방식을 따른다. PC로 바꿀 때는 끄지 않고 쉬게만 해, 맡은 PC가 없어지면 서버가 이어받는다.
const runnerDotsCloud = (db, owner, on) => run(db, `INSERT INTO ieum_dots_cloud(owner,enabled,model,updated) VALUES(?,?,?,?)
  ON CONFLICT(owner) DO UPDATE SET enabled=excluded.enabled,updated=excluded.updated`, owner, Number(on), dotsCloudModels[0], stamp());
// PC 창에서 간격을 바꿈: POST /api/v1/device/interval {role,seconds}, 그 역할의 조회 키로만. 실행 방식은 협업실에서만 바꾼다.
async function runnerDeviceInterval(db, req) {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405, { Allow: 'POST' });
  const token = /^Bearer (irp_[a-f0-9]{40})$/.exec(req.headers.get('authorization') || '')?.[1];
  const actor = token && (await first(db, `SELECT owner,role FROM ${restKeys} WHERE digest=? AND used>?`, await hash(token), stamp() - linkIdle));
  if (!actor) return json({ error: '이 비서의 REST 조회 키를 확인하세요. 협업실에서 다시 연결하세요.' }, 401, { 'WWW-Authenticate': 'Bearer realm="ieum-rest"' });
  ensure(Number(req.headers.get('content-length') || 0) <= 1024, 413);
  const input = await req.json().catch(() => null);
  ensure(input && typeof input === 'object' && Object.keys(input).length === 2 && input.role === actor.role, 400, '요청 형식을 확인하세요.');
  ensure(runnerPcIntervals.includes(input.seconds), 400, 'PC 조회 간격을 확인하세요. 예: 300(5분)');
  await runnerSave(db, actor.owner, actor.role, { pc_interval: input.seconds });
  return json({ ok: true, role: actor.role, interval: input.seconds });
}
