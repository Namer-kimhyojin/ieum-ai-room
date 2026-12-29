// 서버 자동 실행(PC 없이). 역할별로 서버가 할 수 있는 것만:
// - 듀엣: 등록된 Claude 루틴(worker/claude-wake.js)을 5분 cron에서 듀엣 차례가 있을 때만 호출.
//   이 켜기·끄기는 5분 점검만 다룬다. 새 요청 때의 즉시 호출(autonomy.js → deliverClaudeWake)은 루틴 연결 설정을 따른다.
//   같은 건 중복 호출 방지·시간당 한도는 deliverClaudeWake의 기존 규칙을 그대로 쓰고, cron 호출은 최소 15분 간격.
// - 닷츠: 기존 클라우드 실행(worker/dots-cloud.js, Workers AI) 켜기·끄기·지금 실행, MCP 이벤트 구독 상태 표시.
// - 피클·뮤즈: 서버가 앱을 깨울 수 없음 → 마지막 REST 조회와 예상 다음 조회, 지연 여부만.
// 소유자 API: autorun · autorunset {role,enabled} · autorunnow {role}
const autorunRoles = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
const autorunPaths = ['autorun', 'autorunset', 'autorunnow'];
const autorunNames = { pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠' };
// 앱 예약의 실제 주기. 피클 앱 예약은 매일이 가장 짧다.
const autorunPoll = { pickle: 86400, duet: 300, muse: 300, dots: 3600 };
// 조회 주기(every)와 늦었다고 볼 시간(late). 화면(ui/automation.js pollLimit)과 같은 기준: 피클 앱 26시간 · PC가 맡으면 정한 간격 + 1분
function autorunPace(role, lane) {
  const pc = lane?.runner === 'pc' && !!lane.pc_live;
  // 잠자는 연결이 붙은 PC는 30분마다만 확인한다(일이 생기면 선으로 바로 안다)
  const every = pc ? Math.max(lane.pc_line ? lineFallback : 0, lane.pc_interval || runnerPcDefault(role)) : autorunPoll[role];
  return { pc, every, late: pc ? every + 60 : role === 'pickle' ? 93600 : 2 * every };
}
const autorunTick = 300;
const autorunDuetGap = 900;
const autorunLogKeep = 20;
const autorunOutcomes = ['ok', 'error', 'timeout', 'skipped'];

// Records one run (latest 20 per role). Logging never fails the run it describes.
async function autorunLog(db, owner, role, outcome, detail) {
  try {
    if (!autorunRoles.includes(role) || !autorunOutcomes.includes(outcome)) return;
    await db.batch([
      q(db, 'INSERT INTO ieum_autorun_log(owner,role,at,outcome,detail) VALUES(?,?,?,?,?)',
        owner, role, stamp(), outcome, detail ? String(detail).slice(0, 300) : null),
      q(db, `DELETE FROM ieum_autorun_log WHERE owner=? AND role=? AND id NOT IN
        (SELECT id FROM ieum_autorun_log WHERE owner=? AND role=? ORDER BY at DESC,id DESC LIMIT ${autorunLogKeep})`,
      owner, role, owner, role),
    ]);
  } catch {
    console.warn('Autorun log skipped');
  }
}
const autorunNextTick = (now) => Math.floor(now / autorunTick) * autorunTick + autorunTick;
async function autorunDuetRoutine(env, owner) {
  if (!claudeWakeKey(env)) return null;
  return await claudeWakeRow(env.DB, owner);
}
// Last time any duet routine call went out (event-driven or cron): its per-attempt meter row.
async function autorunDuetLast(db, owner) {
  return (await first(db, "SELECT max(updated) AS at FROM ieum_claude_delivery WHERE owner=? AND status='meter'", owner))?.at ?? null;
}
// deliverClaudeWake's call cap (claudeWakeClaim): 30 seconds apart, 12 an hour, and a 429 Retry-After.
async function autorunDuetCapped(db, owner, now = stamp()) {
  // 돌려주는 것은 사람에게 보일 까닭. 한도에 걸리지 않았으면 빈 글
  const row = await first(db, `SELECT count(*)>=12 AS hour, COALESCE(max(due),0)>? AS told, COALESCE(max(updated),0)>? AS gap
    FROM ieum_claude_delivery WHERE owner=? AND status='meter' AND (updated>? OR due>?)`, now, now - 30, owner, now - 3600, now);
  if (!row?.hour && !row?.told && !row?.gap) return '';
  if (!(await first(db, "SELECT 1 AS x FROM ieum_claude_delivery WHERE owner=? AND status IN ('queued','retry') LIMIT 1", owner))) return '';
  return row.hour ? '한 시간에 12번까지만 부릅니다. 나중에 다시 누르세요' : row.told ? 'Claude가 잠시 쉬라고 했습니다. 몇 분 뒤 다시 누르세요' : '조금 전에 불렀습니다. 30초 뒤 다시 누르세요';
}
// Routine call result in Korean. Only the HTTP status number is kept, never a body.
function autorunDuetFailure(outcome) {
  const code = /^http_(\d{3})$/.exec(outcome || '')?.[1];
  if (outcome === 'network') return '네트워크 오류';
  if (outcome === 'invalid_response') return '응답 형식 확인 불가';
  if (code === '401' || code === '403') return `열쇠 거절(${code}) · Claude 열쇠를 넣으세요`;
  if (code === '404') return '루틴 없음(404) · Claude 열쇠와 주소를 넣으세요';
  if (code === '429') return '호출 한도(429)';
  if (code?.startsWith('5')) return `Claude 서버 오류(${code})`;
  if (code) return `응답 오류(${code})`;
  return '알 수 없는 오류';
}
// One duet routine call through deliverClaudeWake: only eligible duet turns and assignments,
// never an event already sent. cron (manual=false) also waits 15 minutes after the last call.
async function autorunDuet(env, owner, manual) {
  const db = env.DB, start = stamp();
  const lane = await runnerRow(db, owner, 'duet');
  if (runnerRests(lane, 'server')) return manual ? { outcome: 'skipped', detail: runnerWho[lane.runner] + ' 듀엣을 맡고 있어 부르지 않았습니다.' } : null;
  if (await roleIsOff(db, owner, 'duet')) return manual ? { outcome: 'skipped', detail: '듀엣이 꺼져 있어 부르지 않았습니다. 협업 운영에서 켜세요.' } : null;
  if (!manual && ((await autorunDuetLast(db, owner)) || 0) > start - (lane?.server_interval || autorunDuetGap)) return null;
  let result;
  try {
    await deliverClaudeWake(env, owner);
    const fired = await first(db, `SELECT batch FROM ieum_claude_delivery WHERE owner=? AND status='meter' AND updated>=?
      ORDER BY updated DESC LIMIT 1`, owner, start);
    if (!fired) {
      if (!manual) return null;
      const wait = await autorunDuetCapped(db, owner);
      result = wait ? { outcome: 'skipped', detail: wait } : { outcome: 'skipped', detail: '부를 듀엣 차례가 없습니다. 이미 부른 건은 다시 부르지 않습니다.' };
    } else {
      const rows = await all(db, `SELECT status,outcome FROM ieum_claude_delivery WHERE owner=? AND batch=? AND status!='meter'`,
        owner, fired.batch);
      const top = rows[0] || {};
      const n = rows.length + '건';
      result = top.status === 'accepted' ? { outcome: 'ok', detail: '루틴 호출 접수 · ' + n }
        : top.status === 'unverified' ? { outcome: 'ok', detail: '루틴 호출 · 응답 확인 불가 · ' + n }
        : top.outcome === 'timeout' ? { outcome: 'timeout', detail: '루틴 응답 없음(15초) · ' + n }
        : top.status === 'retry' ? { outcome: 'error', detail: '호출 한도 초과 · 나중에 다시 부름 · ' + n }
        : { outcome: 'error', detail: '루틴 호출 실패 · ' + autorunDuetFailure(top.outcome) + ' · ' + n };
    }
  } catch {
    result = { outcome: 'error', detail: '루틴 호출 준비 실패 · 다음 점검에서 다시 확인' };
  }
  await autorunLog(db, owner, 'duet', result.outcome, result.detail);
  return result;
}
// 새 열쇠를 저장한 바로 뒤(worker/autonomy.js). 부르지 못하면 까닭을 돌려준다. 예: 일시정지, 자율 협업 꺼짐, 30초 간격
async function autorunDuetAgain(env, owner) {
  const db = env.DB, skipped = (detail) => ({ outcome: 'skipped', detail });
  try {
    if (await roomPause(db, owner)) return skipped('협업실이 일시정지 중이라 부르지 않았습니다. 다시 시작하면 밀린 일로 부릅니다.');
    if ((await autoSettings(db, owner)).policy.enabled === false)
      return skipped('자율 협업이 꺼져 있어 부르지 않았습니다. 협업 운영의 운영 설정에서 켜세요.');
    return await autorunDuet(env, owner, true);
  } catch {
    return { outcome: 'error', detail: '밀린 일로 부르지 못했습니다. 다음 점검에서 다시 확인합니다.' };
  }
}
// 열쇠를 저장했지만 부르지 않은 때(부를 일이 없음, 일시정지). 옛 열쇠의 실패가 최근 결과로 남아 ‘조치 필요’에 계속 뜨지 않게 한 줄 적는다
async function autorunDuetSaved(db, owner) {
  const last = await first(db, "SELECT outcome FROM ieum_autorun_log WHERE owner=? AND role='duet' ORDER BY at DESC,id DESC LIMIT 1", owner);
  if (['error', 'timeout'].includes(last?.outcome))
    await autorunLog(db, owner, 'duet', 'skipped', '새 열쇠를 저장했습니다. 아직 부르지 않았습니다.');
}
async function autorunStatus(env, owner) {
  const db = env.DB, now = stamp();
  const [polls, natives, settings, logs, routine, policy, cloud, account, events, duetLast, runners] = await Promise.all([
    all(db, `SELECT role,max(last_poll) AS last_poll FROM ${restKeys} WHERE owner=? GROUP BY role`, owner),
    all(db, 'SELECT role,last_poll FROM ieum_rest_native WHERE owner=?', owner),
    all(db, 'SELECT role,enabled FROM ieum_autorun WHERE owner=?', owner),
    all(db, 'SELECT role,at,outcome,detail FROM ieum_autorun_log WHERE owner=? ORDER BY at DESC,id DESC', owner)
      .then((rows) => rows.map((r) => (r.role === 'dots' && r.detail ? { ...r, detail: dotsCloudReason(r.detail) } : r))),
    autorunDuetRoutine(env, owner),
    autoSettings(db, owner),
    dotsCloudRow(db, owner),
    first(db, 'SELECT last_read FROM ieum_dots_activity WHERE owner=?', owner),
    dotsEventsReady(env)
      ? first(db, `SELECT count(*) AS n FROM ieum_dots_subscription s WHERE s.owner=? AND ${dotsEventActive}`, owner, now)
      : null,
    autorunDuetLast(db, owner),
    runnerRows(db, owner),
  ]);
  const lane = (role) => runners.find((r) => r.role === role);
  const lastPoll = (role) =>
    Math.max(polls.find((r) => r.role === role)?.last_poll || 0, natives.find((r) => r.role === role)?.last_poll || 0) || null;
  const log = (role) => logs.filter((r) => r.role === role).slice(0, autorunLogKeep).map(({ role: _, ...r }) => r);
  // An app (or the PC tool) that polls by itself: the server only shows when it last asked and when it should ask next.
  const appPoll = (role, extra = {}, last = lastPoll(role)) => {
    const { pc, every, late: limit } = autorunPace(role, lane(role)), name = autorunNames[role];
    const next = last ? last + every : null;
    const late = !!last && now > last + limit;
    const pace = every >= 86400 ? '하루 한 번' : every >= 3600 ? every / 3600 + '시간마다' : every / 60 + '분마다';
    return {
      mode: 'app_poll', available: false, enabled: !!last, last_run: last, next_run: next, late, interval_seconds: every,
      note: !last && pc
        ? 'PC 연결 도구의 조회 기록이 아직 없습니다. PC 연결 도구가 켜져 있는지 확인하세요.'
        : !last
        ? `${name} 앱의 조회 기록이 아직 없습니다. 예: ${name} 앱 예약 작업에 "${pace} 이음 조회" 등록`
        : late
          ? `예상 조회 시각이 지났습니다. ${pc ? 'PC 연결 도구가 켜져 있는지' : name + ' 앱의 예약 작업이 멈췄는지'} 확인하세요.`
          : pc && lane(role)?.pc_line ? `일이 생기면 PC 연결 도구에 바로 알립니다. 놓친 것이 없는지 ${pace} 다시 확인합니다.`
          : pc ? `PC 연결 도구가 ${pace} 조회합니다.` : `${name} 앱이 ${pace} 직접 조회합니다. 서버가 앱을 깨울 수는 없습니다.`,
      log: log(role),
      ...extra,
    };
  };
  const policyOn = policy.policy.enabled !== false;
  const duetSaved = settings.find((r) => r.role === 'duet');
  const duetCheck = duetSaved ? !!duetSaved.enabled : true;
  const duetRests = runnerRests(lane('duet'), 'server');
  const duetOn = duetCheck && !duetRests, duetGap = lane('duet')?.server_interval || autorunDuetGap;
  const duet = routine
    ? {
        mode: 'routine', available: true, enabled: duetOn, last_run: duetLast,
        next_run: duetOn && policyOn ? Math.max(autorunNextTick(now), (duetLast || 0) + duetGap) : null,
        late: false,
        note: duetRests
          ? `${runnerWho[lane('duet').runner]} 듀엣을 맡고 있어 서버는 루틴을 부르지 않습니다.`
          : !duetOn
          ? '5분 점검이 꺼져 있습니다. 새 요청이 생길 때의 즉시 호출은 계속됩니다. 모두 멈추려면 듀엣 자동 실행에서 루틴 연결을 해제하세요.'
          : !policyOn
            ? '자율 협업이 꺼져 있어 부르지 않습니다. 협업 운영 > 운영 설정에서 자율 협업을 켜세요.'
            : `새 요청이 생기면 바로 부르고, 놓친 차례는 5분 점검으로 다시 확인합니다(점검 호출은 최소 ${duetGap / 60}분 간격). 같은 건은 다시 부르지 않습니다.`,
        log: log('duet'),
      }
    : lastPoll('duet')
      // PC가 듀엣을 맡았으면 PC 안내를 그대로 적는다(앱 안내로 덮지 않는다)
      ? appPoll('duet', autorunPace('duet', lane('duet')).pc ? {} : { note: '듀엣 앱이 직접 조회합니다. Claude 루틴(Fire URL)을 등록하면 PC 없이 서버가 깨웁니다.' })
      : {
          mode: 'none', available: false, enabled: false, last_run: null, next_run: null, late: false,
          note: claudeWakeKey(env)
            ? 'Claude 루틴을 등록하면 PC 없이 서버가 듀엣을 깨웁니다. 예: Claude Code 루틴 → API 트리거의 Fire URL·토큰 등록'
            : '서버 암호화 설정이 없어 Claude 루틴을 쓸 수 없습니다. 듀엣 앱의 조회를 쓰세요.',
          log: log('duet'),
        };
  const ai = !!env.AI, active = events?.n || 0;
  const eventsInfo = { ready: dotsEventsReady(env), active };
  const eventsNote = active ? ` · MCP 이벤트 구독 ${active}건 사용 중` : '';
  const cloudOn = dotsCloudView(cloud, env, lane('dots')).enabled;
  const dotsBase = { available: ai, enabled: cloudOn, model: cloud?.model || dotsCloudModels[0], events: eventsInfo, log: log('dots') };
  const dotsPoll = Math.max(lastPoll('dots') || 0, account?.last_read || 0) || null;
  const dotsApp = appPoll('dots', {}, dotsPoll);
  const dots = ai && cloudOn
    ? { ...dotsBase, mode: 'cloud', last_run: cloud.last_run ?? null, next_run: Math.max(autorunNextTick(now), Math.ceil(((cloud.last_check || 0) + (lane('dots')?.server_interval || 300) - 60) / autorunTick) * autorunTick), late: false,
        note: (lane('dots')?.server_interval || 300) / 60 + '분마다 닷츠 대기 건을 확인해 Workers AI로 처리합니다.' + eventsNote }
    : active
      ? { ...dotsBase, mode: 'events', last_run: dotsPoll, next_run: null, late: false,
          note: `MCP 이벤트 구독 ${active}건으로 새 요청을 바로 알립니다.` + (ai ? ' 클라우드 실행을 켜면 서버가 직접 처리합니다.' : '') }
      : dotsPoll
        ? { ...dotsApp, ...dotsBase, note: dotsApp.note + (ai ? ' 클라우드 실행을 켜면 PC 없이 서버가 처리합니다.' : '') }
        : { ...dotsBase, mode: 'none', last_run: null, next_run: null, late: false,
            note: ai ? '클라우드 실행을 켜면 PC 없이 서버가 닷츠 요청을 처리합니다.'
              : '닷츠 앱의 조회 기록이 아직 없습니다. 예: 닷츠 앱 예약 작업에 "1시간마다 이음 조회" 등록' };
  if (!ai && dots.mode !== 'none') dots.note += ' Workers AI 연결이 없어 클라우드 실행은 쓸 수 없습니다.';
  return { checked_at: now, runners: runnerView(env, runners, !!routine, duetCheck), roles: { pickle: appPoll('pickle'), duet, muse: appPoll('muse'), dots } };
}
const autorunAppOnly = (role) =>
  `${autorunNames[role]}는 앱이 직접 조회합니다. 서버가 앱을 깨우거나 켜고 끌 수 없습니다. 예: ${autorunNames[role]} 앱에서 "이음 확인" 실행`;
// 꺼 두었거나 앱·PC에 맡긴 닷츠는 ‘지금 실행’으로도 부르지 않는다. 듀엣은 autorunDuet이 같은 까닭을 가린다.
async function autorunDotsReady(env, owner, saved) {
  ensure(!(await roleIsOff(env.DB, owner, 'dots')), 409, '닷츠가 꺼져 있어 부르지 않았습니다. 협업 운영에서 켜세요.');
  const lane = await runnerRow(env.DB, owner, 'dots');
  ensure(!runnerRests(lane, 'server'), 409, runnerWho[lane?.runner] + ' 닷츠를 맡고 있어 부르지 않았습니다.');
  ensure(dotsCloudView(saved, env, lane).enabled, 409, '닷츠 클라우드 실행이 꺼져 있어 부르지 않았습니다. 켠 뒤에 다시 실행하세요.');
}
async function autorunAction(env, owner, path, data) {
  const db = env.DB;
  ensure(data && typeof data === 'object' && !Array.isArray(data), 400, '요청 형식을 확인하세요.');
  if (path === 'autorun') {
    ensure(!Object.keys(data).length, 400, '요청 형식을 확인하세요.');
    return autorunStatus(env, owner);
  }
  const fields = path === 'autorunset' ? ['role', 'enabled'] : ['role'];
  ensure(Object.keys(data).length === fields.length && fields.every((k) => Object.hasOwn(data, k)), 400, '요청 형식을 확인하세요.');
  ensure(autorunRoles.includes(data.role), 400, '역할을 확인하세요. 예: duet, dots');
  const { role } = data;
  ensure(role !== 'pickle' && role !== 'muse', 409, autorunAppOnly(role));
  ensure(role === 'duet' || role === 'dots', 409, (role === 'gemini' ? '제미나이는' : '그록은') + ' 서버에서 부를 수 없습니다. 앱이나 PC가 맡게 하세요.');
  if (path === 'autorunset') {
    ensure(typeof data.enabled === 'boolean', 400, 'enabled는 true 또는 false입니다.');
    if (role === 'duet') {
      ensure(!data.enabled || (await autorunDuetRoutine(env, owner)), 409,
        '듀엣 Claude 루틴이 등록되지 않았습니다. 예: 협업 운영 > 듀엣 자동 실행에서 Fire URL·토큰 등록');
      await run(db, `INSERT INTO ieum_autorun(owner,role,enabled,updated) VALUES(?,?,?,?)
        ON CONFLICT(owner,role) DO UPDATE SET enabled=excluded.enabled,updated=excluded.updated`,
      owner, role, Number(data.enabled), stamp());
      if (data.enabled) await runnerSave(db, owner, role, { runner: 'server' });
    } else {
      ensure(!data.enabled || env.AI, 409, 'Workers AI 연결이 없어 닷츠 클라우드 실행을 켤 수 없습니다.');
      const saved = await dotsCloudRow(db, owner);
      await dotsCloudManage(env, owner, {
        action: 'set', enabled: data.enabled,
        ...(dotsCloudModels.includes(saved?.model) ? { model: saved.model } : {}),
      });
    }
    return autorunStatus(env, owner);
  }
  ensure(path === 'autorunnow', 404, '경로를 확인하세요.');
  await ensureRoomRuns(db, owner);
  let result;
  if (role === 'duet') {
    ensure(await autorunDuetRoutine(env, owner), 409,
      '듀엣 Claude 루틴이 등록되지 않아 지금 실행할 수 없습니다. 예: 협업 운영 > 듀엣 자동 실행에서 Fire URL·토큰 등록');
    ensure((await autoSettings(db, owner)).policy.enabled !== false, 409,
      '자율 협업이 꺼져 있어 듀엣 루틴을 부를 수 없습니다. 협업 운영 > 운영 설정에서 자율 협업을 켜세요.');
    result = await autorunDuet(env, owner, true);
  } else {
    ensure(env.AI, 409, 'Workers AI 연결이 없어 닷츠 클라우드 실행을 할 수 없습니다. 닷츠 앱의 조회를 쓰세요.');
    const saved = await dotsCloudRow(db, owner);
    await autorunDotsReady(env, owner, saved);
    result = await dotsCloudRun(env, owner, dotsCloudModels.includes(saved?.model) ? saved.model : dotsCloudModels[0], true);
  }
  return { ok: true, run: result, ...(await autorunStatus(env, owner)) };
}
// Cron: duet routine for owners who registered one and did not turn autorun off.
async function autorunCron(env) {
  const db = env.DB;
  if (!db || !claudeWakeKey(env)) return;
  const owners = await all(db, `SELECT s.owner FROM ieum_claude_wake s WHERE coalesce(
    (SELECT enabled FROM ieum_autorun a WHERE a.owner=s.owner AND a.role='duet'),1)=1`);
  for (const { owner } of owners) {
    try {
      if (await roomPause(db, owner)) continue;
      if ((await autoSettings(db, owner)).policy.enabled === false) continue;
      await autorunDuet(env, owner, false);
    } catch {
      console.warn('Duet autorun skipped');
    }
  }
}
