// 업무함 파일 제작 의뢰(결과물). 업무마다 '무엇을·어떤 형식으로·누가' 만드는지와 진행 상태를 둡니다.
// 상태: requested(요청됨) → accepted(접수됨, eta) → submitted(제출됨: file_id 또는 fallback_text)
//       → confirmed(확인됨) | revision(수정 요청, note=사유) → accepted …
// 권한: 담당 역할만 접수·제출, 소유자만 확인·수정 요청·대신 올리기. 파일은 자료실(ieum_file)에 남습니다.
// 직접 업로드 주소(POST /api/v1/files/upload)는 연결 키(Bearer) 또는 같은 출처의 소유자 로그인만 받습니다.
const deliverableOpen = ['requested', 'accepted', 'revision'];
const deliverableLabels = { requested: '요청됨', accepted: '접수됨', submitted: '제출됨', confirmed: '확인됨', revision: '수정 요청' };
const deliverableEtaMinutes = 30 * 1440;
const deliverableTextMax = 20000;
// 업무 목록·상세에 결과물 상태를 함께 읽는 열. j는 ieum_job 별칭입니다.
// 함수 선언(호이스팅): worker/coordination.js의 jobSelect가 모듈을 읽을 때 바로 부릅니다.
function deliverableStateSql(alias) {
  return `(SELECT json_group_array(json_object('id',d.id,'position',d.position,'kind',d.kind,
  'format',d.format,'options',json(d.options),'role',d.role,'status',d.status,'eta',d.eta,'file_id',d.file_id,
  'fallback_text',d.fallback_text,'uploaded_by',d.uploaded_by,'note',d.note,'revision',d.revision,'updated_at',d.updated_at))
  FROM (SELECT * FROM ieum_deliverable x WHERE x.owner=${alias}.owner AND x.job_id=${alias}.id ORDER BY x.position) d) AS deliverable_state`;
}

function deliverableSpec(list) {
  const out = capabilityNormalize(list);
  ensure(out.ok, 400, out.error);
  return out.items;
}
// 결과물 비교용 고정 표현(담당·추천 사유 제외). 같은 요청 번호로 다른 결과물을 보내면 거절합니다.
// 이음이 붙인 결과보고 문서(report)는 설정·연결 상태에 따라 달라지므로 비교하지 않고, 사용자가 직접 고른 담당(want)과 형식만 비교합니다.
// 기획이 나온 뒤에 더한 콘텐츠 사진 칸(cut 2번부터)도 비교하지 않는다.
const deliverableKey = (list) => JSON.stringify((list || []).filter((d) => (!d.report || d.want) && !(d.cut > 1)).map((d) => [d.kind, d.format, d.want || d.options]));

// 연결된 역할: 브라우저·연결 키·앱 연결·OAuth·REST 조회 키·ChatGPT 계정(닷츠) 중 하나라도 살아 있으면 연결로 봅니다.
// 앱 연결·OAuth는 토큰이 유효하거나 갱신할 수 있을 때만(projectConnections와 같은 기준) 연결로 봅니다.
// 닷츠 계정 활동은 최근 60일(linkIdle)의 실제 조회·제출만 셉니다. 소유자의 설정 점검(last_setup)과
// '모두 끊기'(보안 기록 lockdown) 이전 활동은 빼므로, 끊은 뒤에는 다시 써야 연결로 봅니다.
async function deliverableReach(db, owner) {
  const t = stamp();
  // D1은 UNION으로 묶을 수 있는 SELECT 수가 작다(too many terms in compound SELECT). 조회를 나눠 보낸다.
  const parts = await Promise.all([
    all(db, `SELECT role FROM ieum_link WHERE owner=? AND (${activeSession})`, owner, policyChange),
    all(db, `SELECT role FROM ${mcpKeys} WHERE owner=? AND used>?`, owner, t - linkIdle),
    all(db, `SELECT role FROM ieum_connect_grant WHERE owner=? AND issued IS NOT NULL AND role IS NOT NULL
       AND ${grantAlive}`, owner, ...grantAliveArgs(t)),
    all(db, `SELECT 'duet' AS role FROM ieum_duet_oauth WHERE owner=? AND issued IS NOT NULL AND ${grantAlive}`, owner, ...grantAliveArgs(t)),
    all(db, `SELECT 'muse' AS role FROM ieum_muse_work WHERE owner=? AND issued IS NOT NULL AND ${grantAlive}`, owner, ...grantAliveArgs(t)),
    all(db, `SELECT role FROM ${restKeys} WHERE owner=? AND used>?`, owner, t - linkIdle),
    all(db, `SELECT 'dots' AS role FROM ieum_dots_activity a WHERE a.owner=?
       AND max(coalesce(a.last_read,0),coalesce(a.last_submit,0))>?
       AND NOT EXISTS(SELECT 1 FROM ieum_security_log s WHERE s.owner=a.owner AND s.event='lockdown'
         AND s.at>=max(coalesce(a.last_read,0),coalesce(a.last_submit,0)))`, owner, t - linkIdle),
  ]);
  const rows = parts.flat();
  return roles.filter((r) => rows.some((x) => x.role === r));
}
// 결과물마다 담당을 정합니다: 사용자 지정 > 역량표 1순위 > (미연결이면) 2순위 > 대체 결과.
// jobRoles: 업무 담당(듀엣·뮤즈·닷츠·제미나이 중).
// 피클은 관리자라, 업무 담당 가운데 연결된 비서가 있으면 후보에서 뺍니다. 사용자가 피클로 정한 결과물은 그대로 둡니다.
// 예) 이미지 · 닷츠 미연결 · 뮤즈 연결됨 → 뮤즈가 대체 결과(프롬프트). 담당이 모두 미연결이면 전처럼 피클(이미지 2순위)
const deliverableHands = (jobRoles, connected) => [...workers.filter((r) => jobRoles.includes(r)),
  ...(connected && jobRoles.some((r) => connected.includes(r)) ? [] : ['pickle'])];
async function deliverablePlan(db, owner, items, jobRoles) {
  if (!items.length) return [];
  const connected = await deliverableReach(db, owner);
  const allowed = deliverableHands(jobRoles, connected);
  return items.map((item) => {
    ensure(!item.role || item.role === 'pickle' || allowed.includes(item.role), 409, '결과물 담당은 이 업무의 담당이나 피클로 정하세요.');
    const pick = capabilityPick(item.kind, { allowed, connected, fixed: item.role || null });
    ensure(pick, 400, '결과물 담당을 정할 수 없습니다.');
    return { kind: item.kind, format: item.format, options: item.options, role: pick.role, fixed: !!item.role,
      fallback: pick.fallback, reason: pick.reason };
  });
}
// ── 결과보고 문서(report) ── 최종 보고는 피클이 하고, 보고에 붙일 문서는 운영 설정의 담당이 만든다.
// 예) 뮤즈·듀엣 결과 제출 → 듀엣이 docx 제출 → 피클이 그 문서를 붙여 최종 보고
// 담당 결과가 모두 모인 때부터 기한(eta)까지만 기다린다. 기한이 지나면 피클이 문서 없이 보고할 수 있다.
const reportWindow = 2 * 3600;
const reportAsk = '모든 담당 결과가 모이면 결과보고 문서로 정리';
const reportFlag = (job, row) => `json_extract(${job}.deliverables,'$['||${row}.position||'].report')=1`;
const reportOpen = "('requested','accepted','revision')";
// 아직 기다리는 결과보고 문서(job = 업무 표 이름). column 예) '1', 'rd.role'
function reportWaitSql(column, job = 'j') {
  return `SELECT ${column} FROM ieum_deliverable rd WHERE rd.owner=${job}.owner AND rd.job_id=${job}.id
    AND rd.role<>'pickle' AND rd.status IN ${reportOpen} AND (rd.eta IS NULL OR rd.eta>${stamp()}) AND ${reportFlag(job, 'rd')}`;
}
// 역할을 뺀 나머지 담당의 결과가 모두 모였는지(업무 별칭 j).
const reportOthersSql = (role) => workers.filter((k) => k !== role)
  .map((k) => `(instr(j.roles,'${k}')=0 OR j.${k} IS NOT NULL)`).join(' AND ');
// 이 역할이 (배정됐으면 자기 결과를 낸 뒤) 결과보고 문서를 만들 차례인 업무(별칭 j).
function reportDueSql(role) {
  return `((j.${role} IS NOT NULL OR instr(j.roles,'"${role}"')=0) AND j.final IS NULL AND j.closed_at IS NULL AND ${reportOthersSql(role)}
    AND EXISTS (SELECT 1 FROM ieum_deliverable rd WHERE rd.owner=j.owner AND rd.job_id=j.id AND rd.role='${role}'
      AND rd.status IN ${reportOpen} AND ${reportFlag('j', 'rd')}))`;
}
const reportItem = (row) => deliverableItems(row).find((d) => d.report) || null;
const reportOthersIn = (row, role) => JSON.parse(row.roles).every((k) => k === role || row[k]);
// 피클이 기다려야 하는 문서. 없으면 null.
function reportWaiting(row) {
  const d = reportItem(row);
  return d && d.role !== 'pickle' && deliverableOpen.includes(d.status) && (!d.eta || d.eta > stamp()) ? d : null;
}
function reportDue(row, role) {
  const d = reportItem(row);
  return d && d.role === role && deliverableOpen.includes(d.status) && !row.final && !row.closed_at &&
    !row.followup_id && (row[role] || !JSON.parse(row.roles).includes(role)) && reportOthersIn(row, role) ? d : null;
}
// 결과보고 문서 담당 고르기. 연결된 비서만 고르고, 없으면 null(피클이 직접 정리).
async function reportMaker(db, owner, maker, candidates) {
  if (maker === 'pickle') return null;
  const connected = await deliverableReach(db, owner);
  const allowed = candidates.filter((r) => connected.includes(r));
  if (!allowed.length) return null;
  return capabilityPick('doc', { allowed, connected, fixed: allowed.includes(maker) ? maker : null });
}
const reportSpec = (pick, fixed, format = 'docx') => ({ kind: 'doc', format, options: { detail: reportAsk }, role: pick.role,
  fixed, fallback: pick.fallback, reason: pick.reason, report: true });
// ── 정리 맡기기 ── 업무마다 고르는 결과 문서. 예) {"role":"duet","format":"html"} · role: agent(자동 추천)·pickle·비서
// 직접 고른 비서가 꺼졌거나 연결되지 않았으면 다른 비서로 바꾸지 않고 거절해 알린다.
async function reportChoice(db, owner, value) {
  if (value === undefined || value === null) return null;
  ensure(typeof value === 'object' && !Array.isArray(value), 400, '결과 문서(report)를 확인하세요. 예: {"role":"duet","format":"html"}');
  const { role = 'agent', format = 'docx', ...rest } = value;
  ensure(!Object.keys(rest).length && ['agent', ...roles].includes(role) && Object.hasOwn(reportFormats, format), 400,
    '결과 문서(report)는 담당(agent·' + roles.join('·') + ')과 형식(' + Object.keys(reportFormats).join('·') + ')으로 정하세요.');
  if (workers.includes(role)) {
    await ensureRolesOn(db, owner, [role]);
    ensure((await deliverableReach(db, owner)).includes(role), 409,
      roleNames[role] + '의 연결을 확인할 수 없어 결과 문서를 맡길 수 없습니다. 협업 운영에서 연결하거나 다른 담당을 고르세요.');
  }
  return { role, format };
}
// 이 비서가 맡은 결과보고 문서를 위해 자료를 볼 수 있는가: 담당 결과가 모두 모인 뒤에만.
function reportReader(row, role) {
  if (!row?.deliverables || row.test_until) return false;
  return JSON.parse(row.deliverables).some((d) => d.report && d.role === role) && reportOthersIn(row, role);
}
// 정리 담당이 낸 본문(또는 피클의 최종 보고 글)을 고른 형식의 파일로 만들어 자료실에 둔다.
// 원문을 확인하지 못한 결과로 쓴 글이면 누가 정리했든 문서에도 그 사실을 남긴다.
async function reportFile(env, user, job, d, text) {
  // 파일로 만들면 표와 굵은 글씨의 기호가 사라진다. 쓴 원문은 뽑은 글 옆에 그대로 남긴다(worker/vault.js).
  const bytes = tidyDocument({ title: job.title, label: '업무 #' + job.id + ' · 결과보고', text: flowHeldDoc(job, text) }, d.format);
  const title = job.title.replace(/[\\/\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069:*?"<>|.]+/g, ' ').trim().slice(0, 80).trim();
  return deliverableStore(env, user, job, d, '결과보고_' + job.id + '_' + title + '.' + d.format, bytes, text);
}
async function reportDiscard(env, owner, { file, objects }) {
  await run(env.DB, 'DELETE FROM ieum_file WHERE owner=? AND file_id=?', owner, file.file_id);
  await libraryCleanup(libraryStorage(env), objects);
}
// 피클이 정리하는 업무: 최종 보고 글을 고른 형식의 파일로 만들어 보고에 붙인다. 이미 붙였으면 그대로 둔다.
async function reportFinish(env, owner, jobId) {
  const db = env.DB;
  const job = await first(db, `SELECT j.*, ${deliverableStateSql('j')} FROM ieum_job j WHERE j.owner=? AND j.id=? AND j.final IS NOT NULL
    AND j.final_file IS NULL AND j.closed_at IS NULL AND j.deliverables IS NOT NULL`, owner, jobId);
  const d = job && reportItem(job);
  if (!d?.id || d.role !== 'pickle' || !deliverableOpen.includes(d.status)) return;
  // 끝의 분야·꼬리표 줄은 옵시디언 정리에만 쓴다(shared/vault-shape.js). 문서에는 넣지 않는다.
  const made = await reportFile(env, { owner, role: 'pickle' }, job, d, job.final.replace(/(?:\n[ \t]*(?:분야|꼬리표)[ \t]*:[^\n]*)+\s*$/, ''));
  const saved = await first(db, 'UPDATE ieum_job SET final_file=? WHERE owner=? AND id=? AND final_file IS NULL RETURNING id',
    made.file.file_id, owner, jobId);
  if (saved) await deliverableMark(db, owner, d, { file_id: made.file.file_id, by: 'pickle' });
  else await reportDiscard(env, owner, made);
}
// 최종 보고는 이미 저장됐으므로 파일 만들기에 실패해도 보고를 되돌리지 않는다. 서버 점검이 다시 만든다(reportSweep).
// 피클의 독려와 넘기기도 이 길로 온다(worker/manager.js). 피클 화면이 보내는 길을 늘리지 않으려고 최종 보고 도구에 얹었다.
async function saveFinal(env, user, data) {
  if (['nudge', 'hand'].includes(data?.action)) return manageAction(env, user, data);
  // 이음이 이미 대신 마감한 업무면 오류 대신 그렇게 알린다(worker/manager.js manageClosed).
  const saved = await manageOrLate(() => save(env.DB, user, data, true), () => manageClosed(env.DB, user, data?.id));
  if (saved.closed) return saved;
  await reportFinish(env, user.owner, data.id).catch(() => console.warn('Report document pending'));
  return saved;
}
async function reportSweep(env, owner) {
  if (!env.BUCKET) return;
  const rows = await all(env.DB, `SELECT j.id FROM ieum_job j JOIN ieum_deliverable d ON d.owner=j.owner AND d.job_id=j.id
    WHERE j.owner=? AND j.final IS NOT NULL AND j.final_file IS NULL AND j.closed_at IS NULL AND d.role='pickle'
      AND d.status IN ${reportOpen} AND ${reportFlag('j', 'd')} ORDER BY j.id DESC LIMIT 3`, owner);
  for (const { id } of rows) await reportFinish(env, owner, id).catch(() => console.warn('Report document pending'));
}
// 끈 비서가 맡은 정리는 피클이 이어받는다.
async function reportHandBack(db, owner, role, tries = 3) {
  const rows = await all(db, `SELECT j.id,j.deliverables,d.id AS item,d.position FROM ieum_job j JOIN ieum_deliverable d ON d.owner=j.owner AND d.job_id=j.id
    WHERE j.owner=? AND j.final IS NULL AND j.closed_at IS NULL AND d.role=? AND d.status IN ${reportOpen} AND ${reportFlag('j', 'd')}`, owner, role);
  let again = false;
  for (const r of rows) {
    const spec = JSON.parse(r.deliverables);
    spec[r.position].role = 'pickle';
    // 상태 줄을 먼저, 업무의 목록을 나중에 바꾼다. 둘 다 읽은 목록 그대로일 때만 바뀌어 담당이 갈라지지 않는다.
    const [, saved] = await db.batch([
      q(db, `UPDATE ieum_deliverable SET role='pickle',status='requested',eta=NULL,updated_at=? WHERE owner=? AND id=? AND role=? AND status IN ${reportOpen}
        AND EXISTS (SELECT 1 FROM ieum_job j WHERE j.owner=ieum_deliverable.owner AND j.id=ieum_deliverable.job_id AND j.final IS NULL AND j.deliverables=?)`,
      stamp(), owner, r.item, role, r.deliverables),
      q(db, `UPDATE ieum_job SET deliverables=? WHERE owner=? AND id=? AND final IS NULL AND deliverables=?
        AND EXISTS (SELECT 1 FROM ieum_deliverable d WHERE d.owner=ieum_job.owner AND d.id=? AND d.role='pickle') RETURNING id`,
      JSON.stringify(spec), owner, r.id, r.deliverables, r.item),
    ]);
    again ||= !saved.results.length;
  }
  // 그사이 목록이 바뀐 업무는 다시 읽어 넘긴다.
  if (again && tries > 1) await reportHandBack(db, owner, role, tries - 1);
}
// 새 업무의 결과물 목록에 결과보고 문서를 더한다. 사용자가 보고서를 직접 지정했거나 자리가 없으면 그대로 둔다.
// ask: 업무별로 고른 정리 담당과 형식(reportChoice). 고른 비서는 배정하지 않았어도 맡고, 자동 추천할 비서가 없으면 피클이 정리한다.
async function reportAdd(db, owner, made, jobRoles, forced, ask = null) {
  if (ask) {
    ensure(!made.some((d) => d.kind === 'doc'), 400, '결과 문서와 보고서 결과물은 하나만 고르세요.');
    ensure(made.length < capabilityMax, 400, '결과 문서를 맡기려면 결과물은 ' + (capabilityMax - 1) + '개까지 고르세요.');
    // 배정 요청을 맡긴 뒤 그 비서를 껐으면 피클이 정리한다.
    const gone = (await roleOffList(db, owner)).includes(ask.role);
    const pick = (ask.role === 'agent' && (await reportMaker(db, owner, 'agent', jobRoles))) ||
      capabilityPick('doc', { fixed: ask.role === 'agent' || gone ? 'pickle' : ask.role });
    return [...made, { ...reportSpec(pick, ask.role !== 'agent', ask.format), want: ask.role }];
  }
  if (made.some((d) => d.kind === 'doc') || made.length >= capabilityMax) return made;
  const maker = forced || (await autoSettings(db, owner)).policy.job_maker;
  const pick = await reportMaker(db, owner, maker, jobRoles);
  return pick ? [...made, reportSpec(pick, pick.role === maker)] : made;
}
// 마지막 담당 결과가 모이면 기한을 시작한다. 담당이 미리 더 늦은 시각을 알렸으면 그대로 둔다.
async function reportStart(db, owner, jobId, onlyMissing = false) {
  const due = stamp() + reportWindow;
  await run(db, `UPDATE ieum_deliverable SET eta=max(coalesce(eta,0),?) WHERE owner=? AND job_id=? AND status IN ${reportOpen}
    ${onlyMissing ? 'AND eta IS NULL' : ''}
    AND EXISTS (SELECT 1 FROM ieum_job j WHERE j.owner=ieum_deliverable.owner AND j.id=ieum_deliverable.job_id
      AND j.final IS NULL AND ${autoResultsSql} AND ${reportFlag('j', 'ieum_deliverable')})`, due, owner, jobId);
}
// 담당 결과를 되돌리면 이미 낸 문서도 새 결과로 다시 정리하게 한다. 기한은 결과가 다시 모일 때 시작한다.
async function reportReopen(db, owner, jobId) {
  await run(db, `UPDATE ieum_deliverable SET revision=revision+(status IN ('submitted','confirmed')),
    note=CASE WHEN status IN ('submitted','confirmed') THEN '담당 결과가 바뀌어 다시 정리' ELSE note END,
    status=CASE WHEN status IN ('submitted','confirmed') THEN 'revision' ELSE status END,eta=NULL,updated_at=?
    WHERE owner=? AND job_id=? AND EXISTS (SELECT 1 FROM ieum_job j WHERE j.owner=ieum_deliverable.owner
      AND j.id=ieum_deliverable.job_id AND ${reportFlag('j', 'ieum_deliverable')})`, stamp(), owner, jobId);
}
// 토론 결론은 피클이 쓴다. 운영 설정에서 다른 비서를 고르면 그 결론을 문서로 만드는 업무를 하나 등록한다.
// 예) 피클 결론 저장 → 업무 '토론 결과보고서 · 제목'(듀엣) → 듀엣 docx 제출 → 피클 최종 보고
async function reportDebate(db, user, id, state) {
  const { owner } = user, { room } = state;
  const maker = (await autoSettings(db, owner)).policy.debate_maker;
  if (maker === 'pickle' || room.job_id || !room.report) return null;
  const off = await roleOffList(db, owner);
  const pick = await reportMaker(db, owner, maker, workers.filter((r) => !off.includes(r)));
  if (!pick) return null;
  const job = await create(db, user, {
    title: ('토론 결과보고서 · ' + room.title).slice(0, 160),
    source: '토론 #' + id + '에서 피클이 저장한 결론입니다.\n\n' + autoReportText(room.report),
    roles: [pick.role],
    tasks: { [pick.role]: '토론 결론에서 확정된 내용과 남은 결정을 구분해 요약하세요. 이어서 결과보고 문서를 만드세요.' },
    request_id: 'debate-' + state.link,
  }, pick.role);
  return first(db, `UPDATE ieum_debate SET body=json_set(body,'$.room.job_id',?) WHERE owner=? AND id=? AND status='final'
    AND json_extract(body,'$.room.job_id') IS NULL RETURNING *`, job.id, owner, id);
}
// 최종 보고 직전 확인. 피클은 문서(또는 기한)를 기다리고, 소유자는 바로 보고할 수 있다.
// 돌려주는 값: 최종 보고에 붙일 문서의 파일 번호(없으면 null).
async function reportGate(db, user, job) {
  if (!job.deliverables) return null;
  if (job.final) return job.final_file ?? null;
  await reportStart(db, user.owner, job.id, true);
  const row = await first(db, `SELECT j.*, ${deliverableStateSql('j')} FROM ieum_job j WHERE j.owner=? AND j.id=?`, user.owner, job.id);
  const wait = reportWaiting(row);
  ensure(!wait || user.role === 'owner', 409, wait &&
    roleNames[wait.role] + '의 결과보고 문서를 기다리세요. 문서가 제출되거나 기한이 지나면 최종 보고할 수 있습니다.');
  const d = reportItem(row);
  return d && ['submitted', 'confirmed'].includes(d.status) ? d.file_id ?? null : null;
}
// 업무 행에 적힌 결과물 요청으로 상태 행을 만드는 문장. 이미 있으면 그대로 둡니다(재시도 안전).
// 업무를 넣는 문장 바로 뒤에 묶어 한 번에 저장합니다. 따로 저장하면 그사이 비서를 껐을 때 결과물이 꺼진 비서에게 남습니다.
// column: 업무를 찾는 칸. 예) request_id · parent_id · id
const deliverableRows = (db, owner, column, value, t = stamp()) => q(db, `INSERT INTO ieum_deliverable(owner,job_id,position,kind,format,options,role,created_at,updated_at)
  SELECT j.owner,j.id,d.key,json_extract(d.value,'$.kind'),json_extract(d.value,'$.format'),coalesce(json_extract(d.value,'$.options'),'{}'),json_extract(d.value,'$.role'),?,?
  FROM ieum_job j, json_each(j.deliverables) d WHERE j.owner=? AND j.${column}=? ON CONFLICT(owner,job_id,position) DO NOTHING`, t, t, owner, value);
async function deliverableEnsure(db, owner, job) {
  if (job?.deliverables) await deliverableRows(db, owner, 'id', job.id).run();
}
// 업무 행 → 결과물 목록(상태 포함). 상태 열이 없으면 요청 목록만 보여 줍니다.
function deliverableItems(row) {
  const spec = row?.deliverables ? JSON.parse(row.deliverables) : [];
  if (!spec.length) return [];
  let state = [];
  try {
    state = row.deliverable_state ? JSON.parse(row.deliverable_state) : [];
  } catch {}
  if (!state.length) return spec.map((d, i) => ({ ...d, id: null, position: i, status: 'requested', revision: 0 }));
  return state.map((s) => ({ ...spec[s.position], ...s }));
}
// 결과물 행(DB) + 업무의 요청 목록(추천 사유·대체 여부) → 한 건.
function deliverableFromRow(job, row) {
  const spec = job?.deliverables ? JSON.parse(job.deliverables)[row.position] || {} : {};
  return { ...spec, ...row, options: typeof row.options === 'string' ? JSON.parse(row.options || '{}') : row.options || {} };
}
function deliverableView(d, role) {
  const k = CAPABILITIES.kinds[d.kind];
  const lead = isLeadRole(role);
  return {
    id: d.id,
    ...(d.job_id ? { job_id: d.job_id } : {}),
    kind: d.kind,
    label: k?.label || d.kind,
    format: d.format,
    options: d.options || {},
    role: d.role,
    role_name: roleNames[d.role],
    status: d.status,
    status_label: deliverableLabels[d.status],
    eta: d.eta ?? null,
    file_id: d.file_id ?? null,
    uploaded_by: d.uploaded_by ?? null,
    by_owner: d.uploaded_by === 'owner',
    fallback: !!d.fallback_text,
    ...(d.fallback_text && (lead || role === d.role) ? { fallback_text: d.fallback_text } : {}),
    note: d.note ?? null,
    revision: d.revision ?? 0,
    expects_fallback: !!d.fallback,
    ...(d.report ? { report: true } : {}),
    ...(d.photo ? { photo: true, cut: d.cut ?? 1, ...(d.shot ? { line: d.line, shot: d.shot } : {}) } : {}),
    ...(d.missed ? { missed: true } : {}),
    ...(d.reason ? { reason: d.reason } : {}),
    request: capabilityAsk(d),
    updated_at: d.updated_at ?? null,
  };
}
// 업무 응답(present)에 붙는 결과물 요약. 결과물이 없는 업무는 기존 응답 그대로입니다.
function deliverablePresent(row, role) {
  const items = deliverableItems(row).filter((d) => (isLeadRole(role) || d.role === role) && !(d.photo && (role === 'pickle' ? d.role === 'pickle' : role !== 'owner' && !contentHelper(row, role))))
    // 문서가 오기 전에 최종 보고했으면 '정리 없이 보고'로 표시한다.
    .map((d) => (d.report && d.role !== 'pickle' && row.final && deliverableOpen.includes(d.status) ? { ...d, missed: true } : d));
  if (!items.length) return {};
  return {
    deliverables: items.map((d) => deliverableView(d, role)),
    // 완료됐거나 수정 요청으로 새 업무가 이어진 업무는 '결과물 대기'에서 뺍니다.
    deliverables_waiting: row.closed_at || row.followup_id ? 0 : items.filter((d) => d.status !== 'confirmed' && !d.missed).length,
  };
}
// 담당의 기본 지시(피클 지시가 없을 때). 예) 결과물 이미지·포스터(png)를 만들어 …
function deliverableTask(items) {
  return '결과물 ' + items.map((d) => CAPABILITIES.kinds[d.kind].label + '(' + d.format + ')').join(', ') +
    '을(를) deliverables 번호로 접수·제출하세요. 업무 결과에는 만든 것·대체한 것·사용자가 할 일을 3줄로 적으세요.';
}
// 담당에게 가는 결과물 안내: 요청문, 접수·제출 방법, 직접 업로드 주소, 대체 규칙, 검색 허용 조건.
function deliverableBrief(items, role, jobId) {
  const lead = isLeadRole(role);
  const mine = items.filter((d) => d.role === role);
  const example = mine[0] || items[0];
  const did = example.id ?? '<결과물 번호>';
  const file = 'result.' + example.format;
  // 웹 문서(html)는 본문으로만 받으므로 파일 올리기 안내를 빼 헛걸음을 막는다.
  const textOnly = example.format === 'html';
  const guide = {
    accept: '접수: ieum_files {"op":"accept","id":' + jobId + ',"deliverable_id":' + did + ',"eta_minutes":60}',
    // 직접 업로드 주소는 연결 키(ieum_…)만 받습니다. 앱·OAuth 연결 토큰은 401이므로 upload_mcp를 쓰게 안내합니다.
    ...(textOnly ? {} : { upload: '연결 키(ieum_…)가 있을 때 파일 올리기(올리면 바로 제출): curl -H "Authorization: Bearer <연결 키>" --data-binary @' + file +
      ' "' + oauthIssuer + CAPABILITIES.upload.direct_path + '?deliverable=' + did + '&name=' + file + '"',
    upload_mcp: '앱·OAuth로 연결했거나 키가 없으면: ieum_files begin(id, name, size, kind="result", deliverable_id) → chunk → finish → submit',
    submit: '파일 제출: ieum_files {"op":"submit","id":' + jobId + ',"deliverable_id":' + did + ',"file_id":<파일 번호>}' }),
    fallback: example.photo ? '못 만들면 바로 알리기: ieum_files {"op":"submit","id":' + jobId + ',"deliverable_id":' + did + ',"fallback_text":"못 만듭니다","reason":"…"} · 이음이 다른 비서에게 맡깁니다. 그림 설명이나 프롬프트는 받지 않습니다.'
      : '못 만들면 대체 결과: ieum_files {"op":"submit","id":' + jobId + ',"deliverable_id":' + did +
      ',"fallback_text":"…","reason":"…"} 예) 이미지 → 생성 프롬프트 3안, 음성 → 화자별 대본 + 낭독 지시',
    ...(mine.some((d) => d.report)
      ? { report_text: '결과보고 문서는 본문만 내면 이음이 ' + mine.find((d) => d.report).format + ' 파일로 만듭니다: ieum_files {"op":"submit","id":' + jobId +
          ',"deliverable_id":' + (mine.find((d) => d.report).id ?? did) + ',"text":"# 제목…"} · 제목 #, 목록 -, 표 |, 굵게 **만 쓰세요.' } : {}),
    rest: 'REST만 쓰면 POST ' + oauthIssuer + '/api/v2/tools/ieum_files 에 같은 JSON',
    limits: '파일 ' + (CAPABILITIES.upload.max_bytes / 1048576) + 'MiB 이하 · ' + CAPABILITIES.upload.formats.join('·') +
      ' · 팟캐스트는 mono 64kbps mp3 권장(10분 ≈ 4.8MB)',
    // 외부 검색은 조사(research) 결과물을 맡은 역할에게만 엽니다. 피클은 맡지 않았으면 취합 때 출처만 확인합니다.
    ...(items.some((d) => CAPABILITIES.kinds[d.kind]?.search && d.role === role)
      ? { search: '조사 결과물을 맡아 외부 검색을 허용합니다. 항목마다 출처 URL과 확인일을 붙이세요. 발송·게시·결제는 하지 마세요.' }
      : lead && items.some((d) => CAPABILITIES.kinds[d.kind]?.search)
        ? { search: '조사는 담당이 출처를 붙여 냅니다. 취합할 때 출처 URL·확인일만 확인하고 직접 검색하지 마세요.' }
        : {}),
    ...(lead
      ? { report: '취합 기준: ① 받은 파일 ② 대체로 받은 것 ③ 사용자가 할 일(예: 닷츠 앱에서 포스터를 내려받아 업무함 결과물 카드의 대신 올리기)' +
        (items.some((d) => d.report) ? ' ④ 제출된 결과보고 문서는 최종 보고에 자동으로 붙으니 내용을 검토해 보고' : '') }
      : {}),
  };
  return { deliverables: items.map((d) => deliverableView(d, role)), deliverable_guide: guide };
}
// 담당이 지금 처리할 결과물(요청됨·수정 요청·접수됨). 순차 협업은 자기 차례이거나 이미 제출한 업무만 보입니다.
// 수정 요청으로 새 업무가 이어진 업무는 빼서, 남은 결과물이 REST 조회(needs_attention)를 계속 깨우지 않게 합니다.
async function deliverableQueue(db, owner, role) {
  ensure(roles.includes(role), 403);
  // 콘텐츠 사진은 기획이 나온 뒤(photo_at) 차례와 상관없이 보인다. 나에게 부탁한 사진은 피클의 할 일이 아니다(worker/content-stages.js).
  const photo = "coalesce(json_extract(j.deliverables,'$['||d.position||'].photo'),0)=1", asked = "json_extract(j.flow,'$.photo_at') IS NOT NULL";
  const visible = workers.includes(role)
    ? ` AND (NOT ${photo} OR (${asked} AND NOT ${contentSettled('j')})) AND ((${photo} AND ${asked}) OR j.flow IS NULL OR json_extract(j.flow,'$.active')='${role}' OR j.${role} IS NOT NULL OR instr(j.roles,'"${role}"')=0)`
    : ` AND coalesce(${reportFlag('j', 'd')},0)=0 AND NOT ${photo}`; // 피클의 결과보고 문서는 최종 보고를 저장할 때 이음이 만든다.
  const rows = await all(
    db,
    `SELECT d.*, j.deliverables AS spec FROM ieum_deliverable d JOIN ieum_job j ON j.owner=d.owner AND j.id=d.job_id
     WHERE d.owner=? AND d.role=? AND d.status IN ('requested','accepted','revision')
       AND j.closed_at IS NULL AND j.test_until IS NULL${visible}
       AND (${photo} OR NOT EXISTS (SELECT 1 FROM ieum_job c WHERE c.owner=j.owner AND c.parent_id=j.id))
       AND (coalesce(${reportFlag('j', 'd')},0)=0 OR ((j.final IS NULL OR d.status='revision') AND ${reportOthersSql(role)}))
     ORDER BY d.status='revision' DESC, d.status='requested' DESC, d.id LIMIT 20`,
    owner,
    role,
  );
  return rows.map(({ spec, ...row }) => {
    const d = deliverableFromRow({ deliverables: spec }, row);
    return { id: d.id, job_id: d.job_id, kind: d.kind, label: CAPABILITIES.kinds[d.kind]?.label || d.kind, format: d.format,
      status: d.status, revision: d.revision, note: d.note ?? null, eta: d.eta ?? null,
      request: capabilityAsk(d), expects_fallback: !!d.fallback, ...(d.report ? { report: true } : {}), ...(d.photo ? { photo: true, cut: d.cut ?? 1 } : {}) };
  });
}
// 결과물 한 건과 그 업무. 소유자·피클은 모두, 담당은 자기 결과물만 봅니다.
async function deliverableRow(db, user, id) {
  ensure(Number.isSafeInteger(id) && id > 0, 400, '결과물 번호(deliverable_id)를 확인하세요.');
  const d = await first(db, 'SELECT * FROM ieum_deliverable WHERE owner=? AND id=?', user.owner, id);
  const job = d && (await first(db, 'SELECT * FROM ieum_job WHERE owner=? AND id=?', user.owner, d.job_id));
  ensure(job && !job.test_until && (isLeadRole(user.role) || (d.role === user.role && visibleJob(job, user.role))),
    404, '결과물을 찾을 수 없습니다.');
  return { d, job };
}
const deliverableExt = (name) => {
  const ext = String(name).slice(String(name).lastIndexOf('.') + 1).toLowerCase();
  return ext === 'jpeg' ? 'jpg' : ext;
};
// ASCII 표식이 나오는 위치들(바이트 검색). 예) ZIP 안 파일 이름, mp4 hdlr 상자.
function deliverableFind(bytes, text) {
  const want = Array.from(text, (c) => c.charCodeAt(0));
  const found = [];
  for (let i = bytes.indexOf(want[0]); i >= 0 && i <= bytes.length - want.length; i = bytes.indexOf(want[0], i + 1))
    if (want.every((b, k) => bytes[i + k] === b)) found.push(i);
  return found;
}
// OOXML 주 파트. 아무 ZIP이나 이름만 바꾼 파일은 거절합니다.
const deliverableOoxml = { docx: 'word/document.xml', pptx: 'ppt/presentation.xml', xlsx: 'xl/workbook.xml' };
// 오디오 전용 브랜드. 그 밖의 일반 브랜드(isom·mp42 …)는 소리 트랙만 있고 영상 트랙이 없어야 합니다.
const deliverableAudioBrands = ['M4A ', 'M4B ', 'M4P ', 'F4A ', 'f4a '];
const deliverableMp4Brands = ['isom', 'iso2', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'dash', '3gp4', '3gp5', '3gp6'];
// 형식 검사(매직 바이트). 확장자만 바꾼 파일을 막습니다. md는 NUL 없는 UTF-8만 받습니다.
// bytes는 파일 전체입니다(자료실 파일도 8MiB 이하라 전체를 읽음).
function deliverableSignature(format, bytes) {
  const hex = Array.from(bytes.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
  const ascii = (from, to) => String.fromCharCode(...bytes.slice(from, to));
  const zip = /^504b0304/.test(hex);
  switch (format) {
    case 'png': return /^89504e470d0a1a0a/.test(hex);
    case 'jpg': return /^ffd8ff/.test(hex);
    case 'webp': return ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP';
    case 'wav': return ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE';
    // MPEG 오디오 프레임: 동기 11비트 + 버전(01 예약 아님) + layer(00이면 AAC ADTS라 거절).
    case 'mp3': return ascii(0, 3) === 'ID3' ||
      (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x18) !== 0x08 && (bytes[1] & 0x06) !== 0);
    case 'm4a': {
      if (ascii(4, 8) !== 'ftyp') return false;
      const brand = ascii(8, 12);
      if (deliverableAudioBrands.includes(brand)) return true;
      if (!deliverableMp4Brands.includes(brand)) return false;
      // hdlr 상자: 크기(4) 'hdlr'(4) 버전·플래그(4) 예약(4) 처리기 종류(4) → 'hdlr' 위치 +12의 'soun'·'vide'
      const handlers = deliverableFind(bytes, 'hdlr').map((i) => ascii(i + 12, i + 16));
      return handlers.includes('soun') && !handlers.includes('vide');
    }
    case 'pdf': return ascii(0, 5) === '%PDF-';
    case 'docx': case 'pptx': case 'xlsx':
      return zip && deliverableFind(bytes, '[Content_Types].xml').length > 0 && deliverableFind(bytes, deliverableOoxml[format]).length > 0;
    case 'md': case 'txt':
      if (bytes.includes(0)) return false;
      try {
        new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        return true;
      } catch {
        return false;
      }
    default: return false;
  }
}
function deliverableName(value, format) {
  const name = valid(value ?? '', 160, '파일 이름(name)').normalize('NFC');
  ensure(!/[\\/\u0000-\u001f\u007f‪-‮⁦-⁩:*?"<>|]/.test(name) && !/^[. ]+$/.test(name) && name.lastIndexOf('.') > 0,
    400, '파일 이름(name)을 확인하세요. 예: podcast.mp3');
  ensure(deliverableExt(name) === format, 400, '이 결과물은 ' + format + ' 파일만 받습니다. 예: result.' + format);
  return name;
}
// 담당이 낸 파일 또는 대체 결과를 '제출됨'으로 기록합니다. 같은 제출을 다시 보내면 그대로 성공합니다.
// 콘텐츠의 저절로 한 예약을 같은 묶음에서 푸는 문장들(worker/content-stages.js). 사진 칸이 읽은 그대로일 때만 푼다.
//   고쳐 달라고 함 → 그 사진이 글에 붙어 있을 때 · mine 내 사진을 올림 → 아직 안 온 칸이어도. 예) 1·2번으로 예약된 뒤 내가 3번을 올림 → 승인을 기다림
async function deliverableFree(db, d, why, mine = false) {
  if ((!mine && !d.file_id) || !(await contentOfJob(db, d.owner, d.job_id))) return [];
  const note = '저절로 올리지 않았습니다. ' + why;
  return contentToMeSql(db, d.owner, d.job_id, note, { stop: note, only: true, when: `(? OR EXISTS (SELECT 1 FROM ieum_post p JOIN ieum_post_image i ON i.post_id=p.id WHERE p.content_id=c.id AND i.file_id=?))
    AND EXISTS (SELECT 1 FROM ieum_deliverable d JOIN ieum_job j ON j.owner=d.owner AND j.id=d.job_id WHERE d.owner=c.owner AND d.id=? AND d.file_id IS ? AND d.status=? AND d.kind='image' AND j.closed_at IS NULL)`,
  args: [Number(mine), d.file_id, d.id, d.file_id, d.status] });
}
// 내가 승인해 예약한 글이나 올리기 시작한 글에는 사진이 더 들어가지 않는다. 올렸다고만 답하지 않고 바로 알린다.
// busy: 올리기 시작한 글이어도 되는가(고쳐 달라고 하면 남은 곳을 멈춘다)
async function deliverableLate(db, d, busy = false) {
  const post = d.kind === 'image' && await first(db, `SELECT ieum_post.approved_by,EXISTS (${contentBusy}) AS busy FROM ieum_post JOIN ieum_content c ON c.id=ieum_post.content_id WHERE c.owner=? AND c.job_id=? AND c.cancelled_at IS NULL AND ieum_post.status='scheduled'`, d.owner, d.job_id);
  ensure(!post || (post.busy ? busy : post.approved_by !== 'owner'), 409, post?.busy ? '이미 올리기 시작한 글이라 사진을 바꿀 수 없습니다.' : '이미 예약한 글이라 사진이 바뀌지 않습니다. 콘텐츠에서 ‘멈추고 고치기’를 누른 뒤 다시 하세요.');
}
// 비서의 사진이 예약한 뒤에 왔으면 들어가지 않는다고 함께 답한다.
const deliverableMissed = async (db, job, d) => (deliverableFromRow(job, d).photo && await contentBooked(db, job.owner, job.id)
  ? { message: '사진은 받았지만, 글이 이미 예약돼 이 사진은 들어가지 않습니다. 다시 보내지 마세요.' } : {});
async function deliverableMark(db, owner, d, { file_id = null, text = null, note = null, by }) {
  const t = stamp();
  const allowed = by === 'owner' ? ['requested', 'accepted', 'revision', 'submitted'] : deliverableOpen;
  if (by === 'owner') await deliverableLate(db, d);
  const free = by === 'owner' && d.file_id !== file_id ? await deliverableFree(db, d, (d.file_id ? '사진을 내 사진으로 바꿨습니다.' : '내 사진을 올렸습니다.') + ' 글과 사진을 보고 승인하세요.', true) : [];
  const saved = (await db.batch([...free, q(
    db,
    `UPDATE ieum_deliverable SET status='submitted',file_id=?,fallback_text=?,note=?,uploaded_by=?,updated_at=?
     WHERE owner=? AND id=? AND role=? AND status IN (${allowed.map(() => '?').join(',')})
     AND EXISTS(SELECT 1 FROM ieum_job j WHERE j.owner=ieum_deliverable.owner AND j.id=ieum_deliverable.job_id AND j.closed_at IS NULL)
     RETURNING *`,
    file_id, text, note, by, t, owner, d.id, d.role, ...allowed,
  )])).at(-1).results[0];
  if (saved) return saved;
  const now = await first(db, 'SELECT * FROM ieum_deliverable WHERE owner=? AND id=?', owner, d.id);
  if (now?.status === 'submitted' && now.uploaded_by === by && now.file_id === file_id && now.fallback_text === text) return now;
  ensure(now?.role === d.role, 409, sorryStale);
  throw new Issue(409, now?.status === 'confirmed' ? '확인이 끝난 결과물입니다.' :
    now?.status === 'submitted' ? '이미 제출한 결과물입니다. 수정 요청을 기다리세요.' : '완료된 업무이거나 상태가 바뀌었습니다. 새로고침하세요.');
}
// 비서나 다른 곳에서 만든 HTML은 받지 않는다. 이음이 본문에서 직접 만든 것만 쓴다(숨은 스크립트 방지).
function reportUploadable(d) {
  ensure(d.format !== 'html', 400, '웹 문서(html)는 파일 대신 본문(text)으로 내세요. 예: {"op":"submit","deliverable_id":' + d.id + ',"text":"# 제목…"}');
}
// 비서가 낸 콘텐츠 사진은 받을 때 모양을 본다. 내가 올린 사진은 화면이 맞춘다(worker/content-stages.js contentPhotoFit).
function deliverablePhoto(user, photo, bytes) {
  const why = photo && user.role !== 'owner' ? contentPhotoFit(contentImageInfo(bytes), bytes.length) : null;
  ensure(!why, 400, why);
}
// 자료실 파일을 결과물로 쓸 수 있는지 확인합니다(같은 업무, 원본 보관, 형식 일치).
async function deliverableFile(env, user, d, fileId, photo = false) {
  reportUploadable(d);
  const { row } = await libraryRow(env.DB, user, fileId);
  ensure(row.job_id === d.job_id && row.object_key, 400, '이 업무 자료실에 올린 파일을 고르세요.');
  if (user.role !== 'owner') ensure(row.author === user.role, 400, '본인이 올린 파일만 제출할 수 있습니다.');
  ensure(deliverableExt(row.name) === d.format, 400, '이 결과물은 ' + d.format + ' 파일만 받습니다.');
  // 파일 전체로 검사합니다. 앞부분만 읽으면 한글 md가 글자 중간에서 잘려 UTF-8 검사에 걸립니다.
  ensure(row.size <= CAPABILITIES.upload.max_bytes, 413, '파일은 8MiB 이하만 결과물로 낼 수 있습니다.');
  const bytes = await libraryBytes(libraryStorage(env), row.object_key, 0, 0);
  ensure(deliverableSignature(d.format, bytes), 415, '파일 내용이 ' + d.format + ' 형식이 아닙니다.');
  deliverablePhoto(user, photo, bytes);
  return row;
}
// 담당만 접수·제출합니다. 쓰기가 허용된 비서 브라우저(browser_write=1)는 업무 결과 제출(/role-api/result)과
// 같이 접수·제출할 수 있고, 읽기 전용 브라우저(browser_write=0, 예전 피클 브라우저 포함)와 시험 연결은 거절합니다.
function deliverableWrite(user, d) {
  if (user.role === 'owner') throw permission();
  ensure(user.browser_write !== 0 && !user.trial, 403, '읽기 전용 연결입니다. 결과물 접수·제출은 MCP·REST 연결이나 새로 연결한 브라우저에서 하세요.');
  ensure(user.role === d.role, 403, '이 결과물의 담당만 접수·제출할 수 있습니다.');
  if (user.role === 'muse')
    ensure(canSubmitMuseDraft(user), 403, '기존 뮤즈 브라우저는 읽기 전용입니다. 소유자가 ‘협업 운영 → 비서 연결’에서 새로 연결해야 합니다.');
}
const deliverableInputs = {
  list: ['id', 'status'],
  accept: ['id', 'deliverable_id', 'eta_minutes'],
  submit: ['id', 'deliverable_id', 'file_id', 'fallback_text', 'reason', 'text'],
  confirm: ['id', 'deliverable_id'],
  revise: ['id', 'deliverable_id', 'reason'],
  proxy: ['id', 'deliverable_id', 'file_id'],
};
// POST /api/deliverables (소유자), /role-api/deliverables (비서 브라우저), ieum_files accept·submit(MCP·REST v2).
// 넘어간 결과물에 온 접수·제출은 보관하거나 안내한다(worker/manager.js).
const deliverableAction = (env, user, data) => manageOrLate(() => deliverableWork(env, user, data),
  () => (['accept', 'submit'].includes(data?.action) ? manageLateItem(env.DB, user, data) : null));
async function deliverableWork(env, user, data) {
  const db = env.DB;
  ensure(data && typeof data === 'object' && !Array.isArray(data), 400);
  const action = data.action ?? 'list';
  const inputs = deliverableInputs[action];
  ensure(inputs && Object.keys(data).every((k) => k === 'action' || inputs.includes(k)), 400,
    '결과물 작업(action)과 입력 항목을 확인하세요. 예: {"action":"accept","deliverable_id":3,"eta_minutes":60}');
  if (action === 'list') return deliverableList(db, user, data);
  const { d, job } = await deliverableRow(db, user, data.deliverable_id);
  if (data.id !== undefined) ensure(data.id === d.job_id, 409, '다른 업무의 결과물입니다. 업무 번호(id)를 확인하세요.');
  ensure(!job.closed_at, 409, '완료된 업무입니다. 수정 요청으로 새 업무를 열어 주세요.');
  const t = stamp();
  const view = (row) => ({ ok: true, deliverable: deliverableView(deliverableFromRow(job, row), user.role) });
  if (action === 'accept') {
    deliverableWrite(user, d);
    const minutes = data.eta_minutes;
    ensure(minutes === undefined || (Number.isInteger(minutes) && minutes >= 1 && minutes <= deliverableEtaMinutes), 400,
      '예상 시간(eta_minutes)은 1~43200분입니다. 예: 60');
    // 결과보고 문서는 기한을 앞당기지 않는다(피클이 문서 없이 먼저 보고하지 않게).
    const eta = deliverableFromRow(job, d).report ? 'max(coalesce(?,0),coalesce(eta,0))' : 'coalesce(?,eta)';
    const saved = await first(db, `UPDATE ieum_deliverable SET status='accepted',eta=nullif(${eta},0),updated_at=?
      WHERE owner=? AND id=? AND role=? AND status IN ('requested','accepted','revision') RETURNING *`,
    minutes === undefined ? null : t + minutes * 60, t, user.owner, d.id, d.role);
    ensure(saved || (await first(db, 'SELECT 1 AS y FROM ieum_deliverable WHERE owner=? AND id=? AND role=?', user.owner, d.id, d.role)), 409, sorryStale);
    ensure(saved, 409, d.status === 'confirmed' ? '확인이 끝난 결과물입니다.' : '이미 제출한 결과물입니다. 수정 요청을 기다리세요.');
    return view(saved);
  }
  if (action === 'submit') {
    deliverableWrite(user, d);
    const hasFile = data.file_id !== undefined, hasText = data.fallback_text !== undefined;
    if (data.text !== undefined) {
      ensure(deliverableFromRow(job, d).report && !hasFile && !hasText && data.reason === undefined, 400,
        '본문(text)은 결과보고 문서에만, 다른 항목 없이 보내세요.');
      ensure(deliverableOpen.includes(d.status), 409, '이미 제출한 결과물입니다. 수정 요청을 기다리세요.');
      const text = valid(data.text, 60000, '본문(text)');
      ensure(!/^\s*(?:<!doctype|<html|<\?xml)/i.test(text), 400,
        '본문(text)은 HTML 코드가 아니라 글로 보내세요. 제목 #, 목록 -, 표 |, 굵게 **만 쓰면 이음이 문서로 만듭니다.');
      const made = await reportFile(env, user, job, d, text);
      try {
        return view(await deliverableMark(db, user.owner, d, { file_id: made.file.file_id, by: user.role }));
      } catch (error) {
        await reportDiscard(env, user.owner, made);
        throw error;
      }
    }
    ensure(hasFile !== hasText, 400, '파일 번호(file_id)나 대체 결과(fallback_text) 중 하나만 보내세요.');
    // 담당 사유는 note에 그대로 남습니다. 소유자 표기('사용자가 대신 올림')를 흉내 내지 못하게 막습니다.
    const reasonOf = (value) => {
      const reason = valid(value, 500, '이유(reason)');
      ensure(!/대신\s*올림/.test(reason.normalize('NFKC')), 400, "이유(reason)에 '대신 올림'은 쓸 수 없습니다. 예: 이미지 생성 기능 없음");
      return reason;
    };
    if (hasFile) {
      const note = data.reason === undefined ? null : reasonOf(data.reason);
      const row = await deliverableFile(env, user, d, data.file_id, !!deliverableFromRow(job, d).photo);
      return { ...view(await deliverableMark(db, user.owner, d, { file_id: row.file_id, note, by: user.role })), ...(await deliverableMissed(db, job, d)) };
    }
    // 콘텐츠 사진 칸은 글을 받지 않는다. 그림 설명이나 ‘못 만듭니다’가 오면 바로 다음 비서에게 맡긴다.
    if (deliverableFromRow(job, d).photo) {
      ensure(deliverableOpen.includes(d.status), 409, '이미 제출한 결과물입니다. 수정 요청을 기다리세요.');
      const passed = await contentPass(db, user.owner, job.id, 'image', user.role, contentCannot);
      ensure(passed, 409, sorryStale);
      env.liveOwner = user.owner;
      return { ok: true, passed: true, message: (passed.to ? '사진은 ' + roleNames[passed.to] + '에게 맡겼습니다.' : '사진은 사용자에게 부탁했습니다.') + ' 글이나 프롬프트는 보내지 않아도 됩니다.' };
    }
    const text = valid(data.fallback_text, deliverableTextMax, '대체 결과(fallback_text)');
    ensure(typeof data.reason === 'string' && data.reason.trim(), 400, '대체 결과에는 이유(reason)를 적어 주세요. 예: 이미지 생성 기능 없음');
    return view(await deliverableMark(db, user.owner, d, { text, note: reasonOf(data.reason), by: user.role }));
  }
  if (user.role !== 'owner') throw permission();
  if (action === 'confirm') {
    const saved = await first(db, `UPDATE ieum_deliverable SET status='confirmed',updated_at=?
      WHERE owner=? AND id=? AND status IN ('submitted','confirmed') RETURNING *`, t, user.owner, d.id);
    ensure(saved, 409, '제출된 결과물만 확인할 수 있습니다.');
    return view(saved);
  }
  if (action === 'revise') {
    const reason = valid(data.reason ?? '', 1000, '수정할 내용(reason)');
    await deliverableLate(db, d, true);
    const saved = (await db.batch([...(await deliverableFree(db, d, '사진을 고쳐 달라고 했습니다: ' + reason)), q(db, `UPDATE ieum_deliverable SET status='revision',note=?,eta=?,revision=revision+1,updated_at=?
      WHERE owner=? AND id=? AND status IN ('submitted','confirmed') RETURNING *`, reason,
    deliverableFromRow(job, d).report ? t + reportWindow : null, t, user.owner, d.id)])).at(-1).results[0];
    ensure(saved, 409, '제출된 결과물에만 수정 요청을 할 수 있습니다.');
    return view(saved);
  }
  // proxy: 소유자가 자료실에 올린 파일을 그 담당의 결과물로 붙입니다('사용자가 대신 올림').
  // 상태를 먼저 바꾸고(확인됨·완료 업무면 409) 성공했을 때만 피클·담당에게 파일을 공유합니다.
  const row = await deliverableFile(env, user, d, data.file_id);
  const saved = await deliverableMark(db, user.owner, d, { file_id: row.file_id, note: '사용자가 대신 올림', by: 'owner' });
  const share = libraryRoleSet(job).filter((r) => r === 'pickle' || r === d.role || JSON.parse(row.roles).includes(r));
  await run(db, 'UPDATE ieum_file SET roles=? WHERE owner=? AND file_id=?', JSON.stringify(share), user.owner, row.file_id);
  return view(saved);
}
async function deliverableList(db, user, data) {
  ensure(data.id === undefined || (Number.isSafeInteger(data.id) && data.id > 0), 400, '업무 번호(id)를 확인하세요.');
  ensure(data.status === undefined || Object.hasOwn(deliverableLabels, data.status), 400, '상태는 requested·accepted·submitted·confirmed·revision 중 하나입니다.');
  const lead = isLeadRole(user.role);
  if (!lead) {
    ensure(workers.includes(user.role), 403);
    const queue = await deliverableQueue(db, user.owner, user.role);
    return { deliverables: queue.filter((d) => (data.id === undefined || d.job_id === data.id) && (!data.status || d.status === data.status)) };
  }
  const rows = await all(
    db,
    `SELECT d.*, j.deliverables AS spec, j.closed_at AS job_closed_at,
       (SELECT c.id FROM ieum_job c WHERE c.owner=j.owner AND c.parent_id=j.id) AS job_followup_id
     FROM ieum_deliverable d JOIN ieum_job j ON j.owner=d.owner AND j.id=d.job_id
     WHERE d.owner=? AND j.test_until IS NULL AND (? IS NULL OR d.job_id=?) AND (? IS NULL OR d.status=?)
     ORDER BY d.job_id DESC, d.position LIMIT 200`,
    user.owner, data.id ?? null, data.id ?? null, data.status ?? null, data.status ?? null,
  );
  // job_followup_id: 수정 요청으로 이어진 새 업무 번호. 그 결과물은 담당 대기열에서 빠지고 대기 수에도 넣지 않습니다.
  const items = rows.map(({ spec, job_closed_at, job_followup_id, ...d }) => ({
    ...deliverableView(deliverableFromRow({ deliverables: spec }, d), user.role),
    ...(job_followup_id ? { job_followup_id } : {}),
    ...(job_closed_at ? { job_closed: true } : {}),
  }));
  return {
    deliverables: items,
    waiting: items.filter((d) => d.status !== 'confirmed' && !d.job_followup_id && !d.job_closed).length,
    ...(user.role === 'owner' ? { capabilities: capabilityReview() } : {}),
  };
}
async function deliverableBody(req, max) {
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      throw new Issue(413, '파일은 8MiB 이하만 올릴 수 있습니다. 팟캐스트는 mono 64kbps mp3로 만들어 주세요.');
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.byteLength;
  }
  return out;
}
// POST /api/v1/files/upload?deliverable=<번호>&name=<파일 이름>[&id=<업무 번호>]
// 본문은 파일 그대로(바이너리). 인증은 Authorization: Bearer <연결 키> 또는 같은 출처의 소유자 로그인.
// 예) curl -H "Authorization: Bearer ieum_…" --data-binary @podcast.mp3 "<협업실>/api/v1/files/upload?deliverable=3&name=podcast.mp3"
// GET은 그 비서가 지금 낼 콘텐츠 그림 칸만 알려 준다. PC 연결 도구가 비서가 만든 그림을 어느 칸에 올릴지 이것으로 안다(daemon/src/pictures.rs).
// 예) { role: 'dots', pictures: [{ id: 41, job: 30, cut: 1 }] }
async function deliverablePictures(db, req, u) {
  ensure(!u.search, 400, '이 주소에는 매개변수를 넣지 마세요.');
  const user = await bridgeIdentity(db, req);
  if (!user) return keyRefused(db, req, 'mcp');
  ensure(workers.includes(user.role), 403);
  return json({ role: user.role, pictures: (await deliverableQueue(db, user.owner, user.role)).filter((d) => d.photo && d.format === 'jpg').map((d) => ({ id: d.id, job: d.job_id, cut: d.cut })) });
}
async function deliverableUpload(env, req, u) {
  const db = env.DB;
  if (req.method === 'GET' && (req.headers.has('authorization') || req.headers.has('x-ieum-key'))) return deliverablePictures(db, req, u);
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405, { Allow: 'POST' });
  const keys = [...u.searchParams.keys()];
  ensure(keys.every((k) => ['deliverable', 'name', 'id'].includes(k)) && new Set(keys).size === keys.length, 400,
    '주소에는 deliverable·name·id만 넣으세요. 키는 Authorization 헤더로 보내세요.');
  const keyed = req.headers.has('authorization') || req.headers.has('x-ieum-key');
  let user;
  if (keyed) {
    user = await bridgeIdentity(db, req);
    if (!user) return keyRefused(db, req, 'mcp');
  } else {
    ensure(req.headers.get('origin') === u.origin, 403, '요청 출처를 확인하세요.');
    user = viewer(req);
  }
  await ensureRoleOn(db, user, { name: 'deliverable', args: { action: 'submit' } });
  const actor = user.role;
  // 속도 제한: 역할(또는 소유자)마다 10분에 10건. 실패한 시도도 셉니다.
  const t = stamp(), rate = CAPABILITIES.upload.rate;
  await run(db, 'DELETE FROM ieum_deliverable_upload WHERE owner=? AND at<?', user.owner, t - 86400);
  const recent = await first(db, 'SELECT count(*) AS n FROM ieum_deliverable_upload WHERE owner=? AND actor=? AND at>?',
    user.owner, actor, t - rate.seconds);
  ensure(recent.n < rate.count, 429, '올리기가 너무 잦습니다. 10분 뒤 다시 시도하세요.');
  await run(db, 'INSERT INTO ieum_deliverable_upload(owner,actor,at) VALUES(?,?,?)', user.owner, actor, t);
  const raw = u.searchParams.get('deliverable');
  ensure(/^[1-9]\d{0,15}$/.test(raw || ''), 400, '결과물 번호(deliverable)를 확인하세요. 예: ?deliverable=3&name=podcast.mp3');
  const found = await manageOrLate(() => deliverableRow(db, user, Number(raw)), () => manageLateItem(db, user, { deliverable_id: Number(raw) }));
  if (!found.d) return json(found);
  const { d, job } = found;
  if (u.searchParams.has('id')) ensure(u.searchParams.get('id') === String(d.job_id), 409, '다른 업무의 결과물입니다.');
  if (actor !== 'owner') deliverableWrite(user, d);
  ensure(!job.closed_at, 409, '완료된 업무입니다.');
  ensure((actor === 'owner' ? [...deliverableOpen, 'submitted'] : deliverableOpen).includes(d.status), 409,
    d.status === 'confirmed' ? '확인이 끝난 결과물입니다.' : '이미 제출한 결과물입니다. 수정 요청을 기다리세요.');
  reportUploadable(d);
  const name = deliverableName(u.searchParams.get('name'), d.format);
  const max = CAPABILITIES.upload.max_bytes;
  const declared = req.headers.get('content-length');
  ensure(declared === null || Number(declared) <= max, 413, '파일은 8MiB 이하만 올릴 수 있습니다. 팟캐스트는 mono 64kbps mp3로 만들어 주세요.');
  const bytes = await deliverableBody(req, max);
  ensure(bytes.length > 0, 400, '빈 파일입니다. --data-binary @파일 로 보내세요.');
  ensure(deliverableSignature(d.format, bytes), 415, '파일 내용이 ' + d.format + ' 형식이 아닙니다.');
  deliverablePhoto(user, !!deliverableFromRow(job, d).photo, bytes);
  const { file, objects } = await deliverableStore(env, user, job, d, name, bytes);
  let saved;
  try {
    saved = await deliverableMark(db, user.owner, d, { file_id: file.file_id, note: actor === 'owner' ? '사용자가 대신 올림' : null, by: actor });
  } catch (error) {
    // 올리는 사이 다른 비서에게 넘어갔으면 파일을 지우지 않고 보관했다고 알립니다(worker/manager.js). 파일은 피클과 소유자만 봅니다.
    const kept = error instanceof Issue && error.code === 409 ? await manageLateItem(db, user, { action: 'submit', deliverable_id: d.id, file_id: file.file_id }) : null;
    if (kept?.kept) {
      await run(db, `UPDATE ieum_file SET roles='["pickle"]' WHERE owner=? AND file_id=?`, user.owner, file.file_id);
      return json(kept);
    }
    // 동시에 온 다른 제출이 먼저 끝났으면(409) 방금 저장한 파일을 지워 결과물에 안 붙은 파일이 남지 않게 합니다.
    await run(db, 'DELETE FROM ieum_file WHERE owner=? AND file_id=?', user.owner, file.file_id);
    await libraryCleanup(libraryStorage(env), objects);
    throw error;
  }
  if (keyed) {
    try {
      await touchBridge(db, req, user);
    } catch {
      console.warn('Could not record MCP activity time');
    }
  }
  env.liveOwner = user.owner;
  return json({ ok: true, deliverable: deliverableView(deliverableFromRow(job, saved), actor), file, ...(await deliverableMissed(db, job, d)) });
}
// 자료실에 결과 파일로 저장합니다. 받는 사람: 피클과 그 담당(소유자는 언제나 볼 수 있음).
async function deliverableStore(env, user, job, d, name, bytes, source = '') {
  const bucket = libraryStorage(env);
  const digest = await libraryDigest(bytes);
  let extracted = { text: '', notice: '' };
  try {
    extracted = await extractFileText(name, bytes);
  } catch {
    extracted = { text: '', notice: '원본은 보존했습니다. 이 문서의 본문을 추출할 수 없습니다.' };
  }
  const key = 'files/' + random();
  const objects = [key];
  await bucket.put(key, bytes);
  if (extracted.text) {
    try {
      await bucket.put(key + '.text', new TextEncoder().encode(JSON.stringify(source ? { ...extracted, source } : extracted)));
      objects.push(key + '.text');
    } catch {
      extracted = { text: '', notice: '원본을 저장했지만 본문 미리보기를 저장하지 못했습니다.' };
    }
  }
  const recipients = libraryRoleSet(job).filter((r) => r === 'pickle' || r === d.role);
  const inserted = await first(
    env.DB,
    `INSERT INTO ieum_file(owner,job_id,author,name,mime,size,kind,version,previous_id,roles,
    created_at,sha256,object_key,drive_url,upload_id,has_text,notice)
    SELECT j.owner,j.id,?,?,?,?,'result',1,NULL,?,?,?,?,NULL,?,?,? FROM ieum_job j
    WHERE j.owner=? AND j.id=? AND j.closed_at IS NULL RETURNING *`,
    user.role, name, libraryTypes[deliverableExt(name)], bytes.byteLength, JSON.stringify(recipients), stamp(), digest, key,
    'deliverable:' + random(), Number(!!extracted.text), extracted.notice || null, user.owner, job.id,
  );
  if (!inserted) {
    await libraryCleanup(bucket, objects);
    throw new Issue(409, '완료된 업무입니다.');
  }
  return { file: libraryMeta(inserted), objects };
}
// 자료실 업로드(begin·write)에 deliverable_id가 있으면 그 결과물의 담당·형식·상태를 확인합니다.
// 결과물 파일은 업무 결과 제출 뒤에도, 최종 보고 뒤에도(완료 확정 전) 올릴 수 있습니다.
async function deliverableTarget(db, user, job, id) {
  const { d } = await deliverableRow(db, user, id);
  ensure(d.job_id === job.id, 409, '다른 업무의 결과물입니다.');
  deliverableWrite(user, d);
  reportUploadable(d);
  ensure(!job.closed_at && deliverableOpen.includes(d.status), 409, '지금은 이 결과물에 파일을 올릴 수 없습니다.');
  return d;
}
