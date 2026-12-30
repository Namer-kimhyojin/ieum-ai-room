// Owners write through the signed-in UI. Connectors see only explicitly
// assigned step projections and cannot invoke owner review operations.
function projectTool(dots = false) {
  return tool(
    dots ? 'ieum_project_dots' : 'ieum_project',
    '문서 파일 만들기에서 이 역할에 허용된 단계만 처리합니다. list와 get으로 확인하세요. submit은 소유자 검토용 초안이며 전달·승인이 아닙니다. 변경에는 현재 version, step_id, generation, 새 request_id가 필요합니다. 일시 중단 단계만 재시도 시각 이후 next를 사용합니다.',
    {
      action: {
        type: 'string',
        enum: ['list', 'get', 'submit', 'issue', 'next'],
      },
      id: num,
      step_id: str,
      version: { ...num, description: '변경할 때 필요합니다. 방금 get이나 list로 받은 제작 요청의 version을 그대로 넣으세요.' },
      generation: num,
      request_id: { type: 'string', pattern: '^[a-zA-Z0-9_-]{8,96}$',
        description: '변경할 때마다 새로 만드는 번호입니다. 영문·숫자·_·- 8~96자. 같은 요청을 다시 보낼 때만 같은 값을 쓰세요.' },
      text: str,
      code: { type: 'string', enum: ['temporary', 'auth', 'quota'] },
    },
    ['action'],
    false,
  );
}
const projectExtension = (format) => ['hwpx', 'pptx', 'png'].includes(format);
const projectRendered = (p) => ({ ...p.input, ...p.rendered_fields });
function projectExtensionGuard(env, input) {
  ensure(
    env.IEUM_EXTENSIONS_DISABLED !== '1' || !input.formats.some(projectExtension),
    503,
    '추가 형식 제작이 중지되어 있습니다. 기존 파일은 계속 받을 수 있습니다. 직접 형식을 바꿔 새로 저장하거나 복구를 기다려 주세요.',
  );
}
const projectStale = '제작 요청이 변경되었습니다. 최신 버전과 승인 범위를 다시 확인하세요.';
function projectInput(raw) {
  const object = (x) => x && typeof x === 'object' && !Array.isArray(x);
  ensure(object(raw));
  const string = (v, n) => {
    if (v == null) return '';
    ensure(
      typeof v === 'string' &&
        v.length <= n &&
        !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/u.test(v) &&
        !/[\ud800-\udfff]/u.test(v),
      400,
      '문자 종류 또는 최대 ' + n + '자 제한을 확인하세요.',
    );
    return v;
  };
  function integer(v) {
    if (v === '' || v == null) return null;
    ensure(Number.isSafeInteger(v), 400, '수량과 금액은 정수로 입력하세요.');
    return v;
  }
  const d = {};
  for (const [k, n] of Object.entries(composeLimits)) d[k] = string(raw[k], n);
  d.capacity = integer(raw.capacity);
  d.budget = integer(raw.budget);
  d.confirmed = {};
  d.sources = {};
  for (const key of Object.keys(composeFacts)) {
    d.confirmed[key] = raw.confirmed?.[key] === true;
    d.sources[key] = string(raw.sources?.[key], 160);
  }
  const entries = raw.items ?? [];
  ensure(Array.isArray(entries) && entries.length <= 30, 400, '예산은 30항목 이내로 입력하세요.');
  d.items = entries.map((row) => {
    ensure(object(row));
    return {
      name: string(row.name, 40),
      quantity: integer(row.quantity),
      price: integer(row.price),
      unit: string(row.unit, 8),
    };
  });
  for (const [key, allowed] of [
    ['formats', Object.keys(composeTypes)],
    ['requestedRoles', roles],
    ['excludedRoles', roles],
  ]) {
    const arr = raw[key] ?? [];
    ensure(
      Array.isArray(arr) && arr.every((v) => allowed.includes(v)) && arr.length === new Set(arr).size,
      400,
      '제작 형식과 담당을 확인하세요. 지원하는 형식은 DOCX, XLSX, PDF, HWPX, PPTX, PNG입니다.',
    );
    d[key] = arr;
  }
  return d;
}
async function projectConnections(db, owner) {
  // A fresh pairing or key rotation is a distinct binding. Never deliver an
  // earlier assignment to a replacement connection. Refreshes retain grant ID.
  const links = await all(
    db,
    `SELECT role, CASE WHEN (${activeSession}) AND browser_write=1 THEN session END AS session,mcp_hash FROM ieum_link WHERE owner=?`,
    policyChange,
    owner,
  );
  links.push(...(await all(db, "SELECT role,NULL AS session,digest AS mcp_hash FROM ieum_role_key WHERE owner=? AND kind='mcp' AND retired_at IS NULL", owner)));
  const bound = Object.fromEntries(roles.map((role) => [role, []]));
  // 갱신 기한이 지난 승인은 연결로 세지 않는다. 묶음 값에는 남겨, 다른 연결로 진행 중인 배정이 무효가 되지 않게 한다.
  const ended = new Set();
  for (const link of links)
    if (roles.includes(link.role)) bound[link.role].push(...[link.session, link.mcp_hash].filter(Boolean));
  for (const [role, table] of [
    ['duet', 'ieum_duet_oauth'],
    ['muse', 'ieum_muse_work'],
  ]) {
    const grants = await all(
      db,
      `SELECT request_hash,${grantAlive} AS alive FROM ${table} WHERE owner=? AND issued IS NOT NULL AND (access_until>? OR refresh_hash IS NOT NULL) ORDER BY request_hash`,
      ...grantAliveArgs(),
      owner,
      stamp(),
    );
    for (const g of grants) {
      bound[role].push(g.request_hash);
      if (!g.alive) ended.add(g.request_hash);
    }
  }
  for (const g of await all(
    db,
    `SELECT role,request_hash,${grantAlive} AS alive FROM ieum_connect_grant WHERE owner=? AND issued IS NOT NULL AND (access_until>? OR refresh_hash IS NOT NULL) ORDER BY request_hash`,
    ...grantAliveArgs(),
    owner,
    stamp(),
  ))
    if (roles.includes(g.role)) {
      bound[g.role].push(g.request_hash);
      if (!g.alive) ended.add(g.request_hash);
    }
  if (
    await first(
      db,
      'SELECT 1 FROM ieum_dots_activity WHERE owner=? AND (last_read IS NOT NULL OR last_submit IS NOT NULL)',
      owner,
    )
  )
    bound.dots.push('account');
  const connected = {},
    connection_versions = {};
  for (const role of roles) {
    connected[role] = bound[role].some((id) => !ended.has(id));
    connection_versions[role] = connected[role]
      ? await hash(JSON.stringify([owner, role, bound[role]]))
      : null;
  }
  return { connected, connection_versions };
}
function projectState(row, live) {
  ensure(row, 404, '이 계정의 제작 요청을 찾을 수 없습니다.');
  const p = {
    ...JSON.parse(row.body),
    id: row.id,
    version: row.version,
    updated: row.updated,
    ...live,
  };
  p.plan = composePlan(p.input);
  return p;
}
async function projectLoad(db, owner, id, live) {
  ensure(Number.isSafeInteger(id) && id > 0, 400, '제작 요청 번호(id)를 확인하세요. 예: 3');
  return projectState(
    await first(db, 'SELECT id,version,updated,body FROM ieum_project WHERE owner=? AND id=?', owner, id),
    live,
  );
}
async function projectView(db, owner, p) {
  const { connection_versions, ...visible } = p;
  visible.capabilities = Object.fromEntries(
    Object.entries(p.capabilities).map(([role, cap]) => {
      const { connection_version, ...data } = cap;
      if (!connection_versions[role] || connection_version !== connection_versions[role])
        data.allowed = false;
      return [role, data];
    }),
  );
  visible.events = await all(
    db,
    'SELECT action,at,role,version FROM ieum_event WHERE owner=? AND project_id=? ORDER BY version DESC LIMIT 60',
    owner,
    p.id,
  );
  visible.warnings = [...checkCompose(projectRendered(p)).errors, ...p.plan.conflicts];
  if (p.artifacts.length && !p.artifacts.some((a) => a.format === 'zip'))
    visible.warnings.push('묶음이 8 MiB를 넘습니다. 개별 파일을 받거나 자료를 나누어 제작하세요.');
  if (p.steps.some((s) => s.status !== 'done'))
    visible.warnings.push('담당 결과를 채택하거나 배정을 직접 처리로 바꿔 주세요.');
  return visible;
}
function projectDigest(owner, p) {
  return hash(
    JSON.stringify([
      owner,
      p.id,
      p.input_version,
      p.input,
      p.steps,
      p.artifacts,
      p.render_version,
      ...(p.rendered_fields ? [p.rendered_fields, p.accepted_report] : []),
    ]),
  );
}
function discardProjectSet(p) {
  delete p.rendered_fields;
  delete p.accepted_report;
  p.artifacts = [];
  p.approval = null;
  p.digest = '';
  p.status = 'draft';
  p.report = '';
  p.render_version = null;
}
function projectStored(p) {
  const {
    id,
    version,
    plan,
    connected,
    connection_versions,
    extensions,
    compose_writable,
    updated,
    events,
    warnings,
    ...business
  } = p;
  const raw = JSON.stringify(business);
  ensure(
    new TextEncoder().encode(raw).length < 750000,
    413,
    '제작 내용이 큽니다. 단계를 나누어 별도로 저장하세요.',
  );
  return raw;
}
async function projectCommit(db, owner, role, p, request, signature, action, objects, decision) {
  const change = random(),
    body = projectStored(p),
    at = new Date().toISOString();
  // An update that lost the version race creates no event, snapshot or file
  // reference. D1 executes these statements atomically and in order.
  const edits = [
    p.id
      ? q(
          db,
          'UPDATE ieum_project SET title=?,status=?,body=?,version=version+1,change_id=?,updated=? WHERE owner=? AND id=? AND version=? RETURNING id,version,updated',
          p.title,
          p.status,
          body,
          change,
          at,
          owner,
          p.id,
          p.version,
        )
      : q(
          db,
          'INSERT INTO ieum_project(owner,request_id,version,title,status,body,change_id,updated) VALUES(?,?,1,?,?,?,?,?) ON CONFLICT(owner,request_id) DO NOTHING RETURNING id,version,updated',
          owner,
          request,
          p.title,
          p.status,
          body,
          change,
          at,
        ),
  ];
  const add = (table, columns, selection, ...args) =>
    edits.push(
      q(
        db,
        `INSERT INTO ${table}(owner,project_id,version,${columns}) SELECT owner,id,version,${selection} FROM ieum_project WHERE owner=? AND change_id=?`,
        ...args,
        owner,
        change,
      ),
    );
  add('ieum_revision', 'body', 'body');
  add('ieum_event', 'request_id,signature,action,role,at', '?,?,?,?,?', request, signature, action, role, at);
  if (decision) add('ieum_approval', 'digest,decision,at', '?,?,?', decision.digest, decision.type, at);
  for (const file of objects)
    add(
      'ieum_artifact',
      'artifact_id,input_version,template,format,sha256,size,object_key',
      '?,?,?,?,?,?,?',
      file.artifact_id,
      p.input_version,
      '1.6.0',
      file.format,
      file.sha256,
      file.size,
      file.key,
    );
  const [write] = await db.batch(edits);
  return write.results[0];
}
async function projectReadFile(env, owner, p, a) {
  const row = await first(
    env.DB,
    'SELECT object_key,sha256,size FROM ieum_artifact WHERE owner=? AND project_id=? AND artifact_id=? AND input_version=?',
    owner,
    p.id,
    a.artifact_id,
    p.input_version,
  );
  const message = '검수 파일이 변경되었거나 누락됐습니다. 최신 입력으로 다시 제작하세요.';
  ensure(row && row.sha256 === a.sha256 && row.size === a.size, 409, message);
  const file = await libraryStorage(env).get(row.object_key);
  ensure(file && file.size === row.size && file.size <= fileSizeLimit, 409, message);
  const data = new Uint8Array(await file.arrayBuffer());
  ensure(data.length === a.size && (await libraryDigest(data)) === a.sha256, 409, message);
  return data;
}
function projectRenderLimit(env) {
  const bytes = Number(env.IEUM_RENDER_MAX_BYTES);
  return Number.isSafeInteger(bytes) && bytes > 0 && bytes < fileSizeLimit ? bytes : fileSizeLimit;
}
// 문서를 만들다 난 오류에서 사용자에게 보여도 되는 말만 고른다. 우리가 쓴 한국어 안내는 그대로, 그 밖의 안쪽 예외(영어 오류 글·줄 번호)는 ''.
// 예) Error('발표 자료의 행사명을 줄여 주세요.') → 그대로 · TypeError('Cannot read properties of undefined …') → ''
function composeSaid(e) {
  const said = String(e?.message || '');
  return e?.name === 'Error' && /[가-힣]/.test(said) ? said.slice(0, 260) : '';
}
async function projectRender(env, owner, p, objects, useAccepted) {
  const fields = {};
  let report = '';
  if (useAccepted) {
    ensure(!p.applied && p.steps.length, 409, projectStale);
    for (const step of p.steps) {
      ensure(
        step.status === 'done' &&
          step.approval &&
          (await stepInputsCurrent(p, step)) &&
          step.approval.digest === (await stepApprovalDigest(p, step, step.approval)),
        409,
        projectStale,
      );
      if (step.id === 'docx' || step.id === 'pdf' || step.id === 'report') {
        ensure(step.role === { docx: 'duet', pdf: 'muse', report: 'pickle' }[step.id], 409, projectStale);
        if (step.id === 'report') report = valid(step.result);
        else fields[step.id === 'docx' ? 'schedule' : 'notice'] = step.result;
      }
    }
    ensure(Object.keys(fields).length || report, 409, '자동으로 반영할 채택 결과가 없습니다.');
  }
  const input = useAccepted ? projectInput({ ...p.input, ...fields }) : p.input;
  const { errors } = checkCompose(input);
  ensure(!errors.length, 422, errors.join(' '));
  ensure(!p.plan.conflicts.length, 409, p.plan.conflicts.join(' '));
  ensure(
    p.steps.every((s) => s.status === 'done'),
    409,
    '각 단계의 결과를 확인하고 채택해 주세요.',
  );
  const bucket = libraryStorage(env);
  let generated;
  try {
    generated = await composeBundle(input, p.input_version);
  } catch (e) {
    // 저장소가 쉬는 중이면 그 안내(503 storage_limit)가 그대로 가게 둔다.
    if (storageLimited(e)) throw e;
    const said = composeSaid(e);
    if (said) throw new Issue(422, '문서 파일을 만들지 못했습니다. ' + said + ' 입력을 조정하거나 기기에서 초안을 확인하세요.');
    // 이음 안쪽 오류는 서버 기록(wrangler tail)에만 남기고, 사용자에게는 할 일만 말한다.
    console.error('compose', e?.stack || String(e));
    throw new Issue(500, '문서를 만들다가 이음 안에서 문제가 생겼습니다. 적은 내용은 그대로 있습니다. 잠시 뒤 다시 눌러 보고, 그래도 안 되면 만들 형식을 줄여 보세요.');
  }
  // A deployment can set a smaller per-object allowance than the hard
  // 8 MiB ceiling. Validate the entire set before the first object write.
  const limit = projectRenderLimit(env);
  const over = generated.find((f) => f.size > limit);
  ensure(
    !over,
    413,
    (over?.format || '').toUpperCase() +
      ' 파일이 서버 제작 한도 ' +
      limit.toLocaleString('ko-KR') +
      '바이트를 초과했습니다. 선택 형식 또는 내용을 줄여 다시 제작하세요. 기기에서 만든 초안은 수동 작업으로 분류되며 자동 실증에 포함되지 않습니다.',
  );
  discardProjectSet(p);
  if (useAccepted) {
    p.rendered_fields = fields;
    p.report = report;
    p.accepted_report = report;
  }
  p.render_version = p.version + 1;
  for (const { data, ...meta } of generated) {
    const key = 'production/' + random() + '/' + meta.format;
    const put = await bucket.put(key, data, {
      onlyIf: { etagDoesNotMatch: '*' },
    });
    ensure(put, 503, '파일 저장을 확인할 수 없습니다. 같은 요청 번호로 다시 확인하세요.');
    const entry = {
      ...meta,
      artifact_id: p.render_version * 10 + p.artifacts.length + 1,
    };
    objects.push({ ...entry, key });
    p.artifacts.push(entry);
  }
  p.status = 'review';
  p.digest = await projectDigest(owner, p);
}
async function projectDecision(env, owner, p, a, decision) {
  ensure(
    p.artifacts.length && p.digest && a.digest === p.digest && (await projectDigest(owner, p)) === p.digest,
    409,
    projectStale,
  );
  ensure(['approve', 'revoke', 'reject', 'finalize-set'].includes(decision));
  if (decision === 'reject' || decision === 'revoke') {
    ensure(decision === 'revoke' ? !!p.approval : p.status === 'review', 409, projectStale);
    p.reason = a.reason ? valid(a.reason, 1000) : '';
    discardProjectSet(p);
    return;
  }
  const final = decision === 'finalize-set';
  ensure(
    final ? p.status === 'approved' && p.approval?.digest === p.digest : p.status === 'review',
    409,
    projectStale,
  );
  ensure(
    !checkCompose(projectRendered(p)).errors.length && p.steps.every((s) => s.status === 'done'),
    409,
    projectStale,
  );
  if (final) {
    ensure(Array.isArray(a.verified), 400, '검수한 파일 목록을 확인하세요.');
    ensure(
      p.artifacts.some((a) => a.format === 'zip'),
      409,
      '개별 파일을 내려받고 자료를 분할한 후 다시 제작하세요.',
    );
    const files = new Set(a.verified);
    ensure(
      files.size === p.artifacts.length &&
        a.verified.length === files.size &&
        p.artifacts.every((x) => files.has(x.sha256)),
      409,
      '모든 파일의 최신 해시를 확인하세요.',
    );
    p.report = valid(a.report === undefined ? p.report : a.report);
  }
  for (const file of p.artifacts) await projectReadFile(env, owner, p, file);
  if (final) p.status = 'final';
  else {
    p.status = 'approved';
    p.approval = {
      at: new Date().toISOString(),
      digest: p.digest,
      version: p.version,
    };
  }
}
function projectCanonical(v) {
  if (Array.isArray(v)) return v.map(projectCanonical);
  if (!v || typeof v !== 'object') return v;
  return Object.fromEntries(
    Object.keys(v)
      .sort()
      .map((k) => [k, projectCanonical(v[k])]),
  );
}
async function projectAction(env, user, path, a) {
  const { owner, role } = user,
    db = env.DB,
    admin = role === 'owner';
  const acting = path === 'step';
  ensure(
    admin || (acting && roles.includes(role) && user.browser_write !== 0),
    403,
    '제작 권한을 확인하세요.',
  );
  if (path === 'projects' && a.op === 'list') {
    const { query = '', status = '', before, limit: pageSize = 200 } = a;
    ensure(Number.isInteger(pageSize) && pageSize >= 1 && pageSize <= 200);
    ensure(typeof query === 'string' && query.length <= 100, 400, '검색어는 100자 이내로 입력하세요.');
    ensure(['', 'draft', 'review', 'approved', 'final'].includes(status), 400, '제작 상태를 확인하세요.');
    // Always scope the query to the owner. Never load project bodies or grants for a list.
    const where = ['owner=?'];
    const params = [owner];
    const term = query.trim();
    if (/^#\d+$/.test(term)) {
      where.push('id=?');
      params.push(term.slice(1));
    } else if (term) {
      // Treat punctuation (including % and _) as a literal part of the title.
      where.push('(instr(lower(title),lower(?))>0 OR CAST(id AS TEXT)=?)');
      params.push(term, term);
    }
    if (status) {
      where.push('status=?');
      params.push(status);
    }
    if (before != null) {
      ensure(
        Number.isSafeInteger(before.id) &&
          before.id > 0 &&
          typeof before.updated === 'string' &&
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(before.updated) &&
          Number.isFinite(Date.parse(before.updated)),
        400,
        '다음 목록의 기준이 올바르지 않습니다. 다시 검색하세요.',
      );
      where.push('(updated,id)<(?,?)');
      params.push(before.updated, before.id);
    }
    const projects = await all(
      db,
      `SELECT id,version,title,status,updated FROM ieum_project
       WHERE ${where.join(' AND ')} ORDER BY updated DESC,id DESC LIMIT ?`,
      ...params,
      pageSize + 1,
    );
    let next = null;
    if (projects.length > pageSize) {
      projects.pop();
      const { id, updated } = projects[pageSize - 1];
      next = { id, updated };
    }
    return { projects, next };
  }
  const live = {
    ...(await projectConnections(db, owner)),
    extensions: env.IEUM_EXTENSIONS_DISABLED !== '1',
    compose_writable: env.IEUM_COMPOSE_DISABLED !== '1',
  };
  if (path === 'projects' && a.op === 'evidence') return projectEvidence(db, owner, a.ids);
  if ((path === 'projects' && a.op === 'get') || path === 'plan')
    return projectView(db, owner, await projectLoad(db, owner, a.id, live));
  if (path === 'artifact') {
    const p = await projectLoad(db, owner, a.id, live);
    const meta = p.artifacts.find((x) => x.artifact_id === a.artifact_id);
    ensure(meta, 404, '현재 버전의 파일이 아닙니다.');
    const data = await projectReadFile(env, owner, p, meta);
    return new Response(data, {
      headers: {
        ...head,
        'Content-Type': libraryTypes[meta.format] || 'application/octet-stream',
        'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(meta.name),
      },
    });
  }
  if (acting && !admin && ['get', 'list'].includes(a.action)) {
    if (a.action === 'list') {
      const rows = await all(
        db,
        `SELECT id,version,body,updated FROM ieum_project
      WHERE owner=? AND status<>'final' AND EXISTS(SELECT 1 FROM json_each(body,'$.steps') WHERE json_extract(value,'$.role')=? AND json_extract(value,'$.status') IN ('ready','retry'))
      ORDER BY updated DESC LIMIT 50`,
        owner,
        role,
      );
      const steps = [];
      for (const row of rows) {
        const p = projectState(row, live);
        if (p.applied || (!live.extensions && p.input.formats.some(projectExtension))) continue;
        for (const { id, version, step_id, generation, label, status, retry_at } of await projectRoleSteps(
          p,
          role,
        )) {
          steps.push({
            id,
            version,
            step_id,
            generation,
            label,
            status,
            retry_at,
          });
        }
      }
      if (env.IEUM_COMPOSE_DISABLED !== `1`) await projectRecordRead(db, owner, role, 0);
      return { steps, skill: roleSkills[role] };
    }
    const p = await projectLoad(db, owner, a.id, live);
    const step = !p.applied && (await projectRoleSteps(p, role)).find((s) => s.step_id === a.step_id);
    ensure(step, 403, '공유되었거나 진행 가능한 작업을 확인하세요.');
    projectExtensionGuard(env, p.input);
    if (env.IEUM_COMPOSE_DISABLED !== '1') {
      await projectRecordRead(db, owner, role, p.id);
      // A retry-state view contains no step data; never use it as proof.
      if (step.status === 'ready') {
        const source = p.steps.find((s) => s.id === step.step_id);
        await run(
          db,
          `INSERT INTO ieum_step_read(owner,project_id,step_id,binding,generation,version,at)
          VALUES(?,?,?,?,?,?,?) ON CONFLICT(owner,project_id,step_id) DO UPDATE SET
          binding=excluded.binding,generation=excluded.generation,version=excluded.version,at=excluded.at
          WHERE excluded.version>=ieum_step_read.version`,
          owner,
          p.id,
          source.id,
          source.binding,
          source.generation,
          p.version,
          new Date().toISOString(),
        );
      }
    }
    return { ...step, skill: roleSkills[role] };
  }
  ensure(
    env.IEUM_COMPOSE_DISABLED !== '1',
    503,
    '현재 문서 파일 만들기는 읽기 전용입니다. 기존 자료를 내려받을 수 있습니다.',
  );
  ensure(
    typeof a.request_id === 'string' && /^[a-zA-Z0-9_-]{8,96}$/.test(a.request_id),
    400,
    '저장 요청 번호(request_id)는 영문·숫자·_·- 8~96자로 보내세요.',
  );
  if (path === 'projectcopy') {
    const p = await projectLoad(db, owner, a.id, live);
    ensure(
      a.consent === true && a.job_id > 0 && a.roles === undefined,
      403,
      '사본을 보관할 업무를 확인하세요.',
    );
    ensure(
      p.status === 'final' &&
        p.version === a.version &&
        p.digest === a.digest &&
        p.approval?.digest === p.digest,
      409,
      projectStale,
    );
    const entry = p.artifacts.find(
      (x) => x.artifact_id === a.artifact_id && x.sha256 === a.sha256 && x.format !== 'zip',
    );
    ensure(entry, 409, '확정한 원본 파일 하나를 선택하세요.');
    // Stable per destination, independent of network retries. Only the
    // existing library ACL dialog can subsequently authorize other readers.
    const key = 'project-' + (await hash(JSON.stringify([owner, p.id, entry.artifact_id, a.job_id])));
    const existing = await knownUpload(env, user, key);
    if (existing) return existing;
    const bytes = await projectReadFile(env, owner, p, entry);
    return commitFile(
      env,
      user,
      {
        id: a.job_id,
        kind: 'source',
        name: '제작' + p.id + '_' + entry.name,
        roles: [],
        size: entry.size,
        sha256: entry.sha256,
      },
      bytes,
      key,
    );
  }
  const action = acting ? a.action : path === 'projects' ? a.op : path === 'approve' ? a.decision : path;
  if (acting)
    ensure(
      (admin ? ['accept', 'return'] : ['submit', 'issue', 'next']).includes(action),
      403,
      '허용되지 않은 작업입니다.',
    );
  if (path === 'projects') ensure(['save', 'apply'].includes(action));
  if (path === 'approve') ensure(['approve', 'revoke', 'reject'].includes(action));
  const signature = await hash(JSON.stringify([path, projectCanonical(a)]));
  async function previous() {
    const event = await first(
      db,
      'SELECT project_id,version,signature FROM ieum_event WHERE owner=? AND role=? AND request_id=?',
      owner,
      role,
      a.request_id,
    );
    if (!event) return null;
    ensure(event.signature === signature, 409, '이미 사용한 요청 번호입니다. 현재 버전을 확인하세요.');
    const p = await projectLoad(db, owner, event.project_id, live);
    if (!admin) {
      ensure(event.version === p.version, 409, projectStale);
      return { ok: true, id: p.id, version: event.version };
    }
    return projectView(db, owner, p);
  }
  const seen = await previous();
  if (seen) return seen;
  const creating = path === 'projects' && action === 'save' && a.id == null;
  const p = creating
    ? { version: 0, input_version: 0, capabilities: {}, steps: [], ...live }
    : await projectLoad(db, owner, a.id, live);
  if (!creating && (p.version !== a.version || p.status === 'final')) {
    const retry = await previous();
    if (retry) return retry;
    throw new Issue(409, projectStale + ' 현재 버전 ' + p.version);
  }
  if (
    !creating &&
    (['render', 'approve', 'finalize-set'].includes(action) ||
      (path === 'assign' && a.steps?.length) ||
      ['submit', 'next', 'accept'].includes(action))
  )
    projectExtensionGuard(env, p.input);
  if (creating) p.run_build = 'v1.6.0';
  else if (p.run_build !== 'v1.6.0') p.run_build = 'legacy';
  const objects = [];
  let decision = p.approval ? { digest: p.approval.digest, type: 'invalidate' } : null;
  if (path === 'projects') {
    const input = projectInput(a.input);
    projectExtensionGuard(env, input);
    if (action === 'apply') {
      ensure(
        p.steps.length && p.steps.every((s) => s.status === 'done'),
        409,
        '완료된 작업만 반영할 수 있습니다.',
      );
      p.applied = true;
    } else {
      p.steps = [];
      p.applied = false;
    }
    p.previous = p.input || null;
    p.input = input;
    p.input_version++;
    p.title = input.title.trim() || '제목 미정';
    p.reason = '';
    discardProjectSet(p);
  } else if (path === 'render') {
    try {
      await projectRender(env, owner, p, objects, a.use_accepted === true);
    } catch (e) {
      // No D1 statements have been attempted at this point.
      await libraryCleanup(
        env.BUCKET,
        objects.map((file) => file.key),
      );
      throw e;
    }
  } else if (['approve', 'finalize-set'].includes(path)) {
    decision = { type: action, digest: p.digest };
    await projectDecision(env, owner, p, a, action);
  } else if (acting || path === 'capability' || path === 'assign') {
    if (p.applied && acting) throw new Issue(409, '결과를 반영한 요청입니다. 다시 배정하세요.');
    if (path === 'assign') {
      ensure(Array.isArray(a.steps) && a.steps.length <= 20);
      if (a.steps.length) ensure(!p.plan.conflicts.length, 409, p.plan.conflicts.join(' '));
      if (p.applied) {
        p.steps = [];
        p.applied = false;
      }
    }
    await projectTransition(p, role, action, a);
    if (action === 'submit') {
      const s = p.steps.find((t) => t.id === a.step_id);
      const read = await first(
        db,
        `SELECT at FROM ieum_step_read
        WHERE owner=? AND project_id=? AND step_id=? AND binding=? AND generation=? AND version=?`,
        owner,
        p.id,
        s.id,
        s.binding,
        s.generation,
        p.version,
      );
      s.read_before_submit = read?.at || null;
    }
    discardProjectSet(p);
    if (action === 'accept')
      decision = {
        type: 'accept',
        digest: p.steps.find((s) => s.id === a.step_id).approval.digest,
      };
  } else throw permission();
  let row;
  try {
    row = await projectCommit(db, owner, role, p, a.request_id, signature, action, objects, decision);
  } catch (e) {
    // D1 may have committed before a transport error. Never delete an R2
    // object on an ambiguous outcome or manufacture a second commit.
    const retry = await previous();
    if (retry) return retry;
    throw e;
  }
  if (!row) {
    // A zero-row CAS is a known lost race. None of our freshly allocated
    // immutable keys are referenced by the winning request.
    if (objects.length) await env.BUCKET.delete(objects.map((o) => o.key)).catch(() => {});
    const retry = await previous();
    if (retry) return retry;
    throw new Issue(409, projectStale);
  }
  if (!admin) return { ok: true, id: row.id, version: row.version };
  return projectView(db, owner, projectState({ ...row, body: projectStored(p) }, live));
}

// Keep authenticated reads separate from general job monitoring. A read can
// come from a person, so it never sets the external scheduler confirmation.
async function projectRecordRead(db, owner, role, id) {
  const now = new Date().toISOString();
  await run(
    db,
    `INSERT INTO ieum_project_check(owner,role,project_id,first_read,last_read,calls)
    VALUES(?,?,?,?,?,1) ON CONFLICT(owner,role,project_id) DO UPDATE SET
    first_read=min(first_read,excluded.first_read),last_read=max(last_read,excluded.last_read),calls=calls+1`,
    owner,
    role,
    id,
    now,
    now,
  );
}
async function projectActivity(db, owner) {
  const checks = await all(
    db,
    `SELECT role,MAX(CASE WHEN project_id=0 THEN last_read END) AS last_list,
    MAX(CASE WHEN project_id<>0 THEN last_read END) AS last_get,
    SUM(CASE WHEN project_id=0 THEN calls ELSE 0 END) AS lists,
    SUM(CASE WHEN project_id<>0 THEN calls ELSE 0 END) AS gets
    FROM ieum_project_check WHERE owner=? GROUP BY role`,
    owner,
  );
  return Object.fromEntries(
    roles.map((r) => [
      r,
      checks.find((c) => c.role === r) || { role: r, last_list: null, last_get: null, lists: 0, gets: 0 },
    ]),
  );
}
// Export timestamps, pseudonymous references and file hashes only. The
// external execution, incidents and human-intervention record stay blank.
async function projectEvidence(db, owner, ids) {
  ensure(
    Array.isArray(ids) &&
      ids.length > 0 &&
      ids.length <= 10 &&
      new Set(ids).size === ids.length &&
      ids.every((n) => Number.isSafeInteger(n) && n > 0),
    400,
    '서로 다른 제작 번호를 1~10개 입력하세요.',
  );
  const marks = ids.map(() => '?').join(',');
  const rows = await all(
    db,
    `SELECT id,version,status,updated,
    json_extract(body,'$.artifacts') AS files, json_extract(body,'$.input.formats') AS formats,
    json_type(body,'$.rendered_fields') AS adopted,
    json_extract(body,'$.run_build') AS build,
    (json_extract(body,'$.report')<>'' AND json_extract(body,'$.accepted_report')=json_extract(body,'$.report')) AS same_report,
    json_array_length(body,'$.steps') AS step_count,
    (SELECT count(*) FROM json_each(body,'$.steps') st
      WHERE json_extract(st.value,'$.status')='done' AND json_type(st.value,'$.read_before_submit')='text'
      AND json_extract(st.value,'$.read_before_submit')<=json_extract(st.value,'$.approval.at')) AS matched_steps,
    (SELECT count(DISTINCT json_extract(st.value,'$.role')) FROM json_each(body,'$.steps') st
      WHERE json_extract(st.value,'$.status')='done' AND json_type(st.value,'$.read_before_submit')='text'
      AND json_extract(st.value,'$.read_before_submit')<=json_extract(st.value,'$.approval.at')) AS matched_roles
    FROM ieum_project WHERE owner=? AND id IN (${marks})`,
    owner,
    ...ids,
  );
  ensure(rows.length === ids.length, 404, '이 협업실의 제작 번호를 확인하세요.');
  const events = await all(
    db,
    `SELECT project_id,MIN(at) as start,
    MAX(CASE WHEN action='submit' THEN at END) as submit,
    COUNT(DISTINCT CASE WHEN action='submit' THEN role END) as submitted
    FROM ieum_event WHERE owner=? AND project_id IN (${marks}) GROUP BY project_id`,
    owner,
    ...ids,
  );
  const reads = await all(
    db,
    `SELECT project_id,MIN(first_read) AS first_read,COUNT(*) AS readers
    FROM ieum_project_check WHERE owner=? AND project_id IN (${marks}) GROUP BY project_id`,
    owner,
    ...ids,
  );
  const results = [];
  for (const id of ids) {
    const p = rows.find((x) => x.id === id),
      e = events.find((x) => x.project_id === id),
      r = reads.find((x) => x.project_id === id);
    const files = JSON.parse(p.files || '[]'),
      formats = JSON.parse(p.formats || '[]');
    const ref = (await hash(JSON.stringify([owner, id, e?.start]))).slice(0, 24);
    results.push({
      job: 'case-' + id,
      request: 'req-' + ref,
      execution: '',
      event: 'ev-' + ref + '-' + p.version,
      start: e?.start || null,
      read: r?.first_read || null,
      submit: e?.submit || null,
      end: p.updated,
      checked: p.status === 'final',
      reported: null,
      actions: p.adopted ? null : ['other'],
      incident: null,
      hashes: Object.fromEntries(files.map((f) => [f.format, f.sha256])),
      formats,
      readers: r?.readers || 0,
      submitters: e?.submitted || 0,
      adopted: !!p.adopted,
      build: p.build || 'legacy',
      step_count: p.step_count,
      matched_steps: p.matched_steps,
      matched_roles: p.matched_roles,
      same_report: !!p.same_report,
    });
  }
  return { records: results };
}
