import { sqliteTable, integer, text, primaryKey, uniqueIndex, index } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';
export const jobs = sqliteTable(
  'ieum_job',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    owner: text('owner').notNull(),
    title: text('title').notNull(),
    source: text('source').notNull(),
    request: text('request_id').notNull(),
    created: integer('created_at').notNull(),
    original: text('roles').notNull(),
    duet: text('duet'),
    muse: text('muse'),
    dots: text('dots'),
    gemini: text('gemini'),
    grok: text('grok'),
    final: text('final'),
    testUntil: integer('test_until'),
    autoStarted: integer('auto_started'),
    automatic: integer('automatic').notNull().default(0),
    createdVia: text('created_via'),
    duetVia: text('duet_via'),
    museVia: text('muse_via'),
    dotsVia: text('dots_via'),
    geminiVia: text('gemini_via'),
    grokVia: text('grok_via'),
    finalVia: text('final_via'),
    // Null keeps pre-existing jobs, parallel work and their access rules unchanged.
    flow: text('flow'),
    reportRequested: integer('report_requested').notNull().default(0),
    parentId: integer('parent_id'),
    feedback: text('feedback'),
    closedAt: integer('closed_at'),
    duetFile: integer('duet_file'),
    museFile: integer('muse_file'),
    dotsFile: integer('dots_file'),
    geminiFile: integer('gemini_file'),
    grokFile: integer('grok_file'),
    finalFile: integer('final_file'),
    // 피클 배정(0033): 사용자 요청 사항과 역할별 지시
    directive: text('directive'),
    tasks: text('tasks'),
    // 파일 제작 의뢰(0041): 결과물 요청 목록 JSON. 진행 상태는 ieum_deliverable
    deliverables: text('deliverables'),
  },
  (t) => [
    uniqueIndex('unique_request').on(t.owner, t.request),
    uniqueIndex('ieum_followup').on(t.owner, t.parentId),
  ],
);
// A target is owner-configured. Only successful queue reads update last_check.
export const monitor = sqliteTable(
  'ieum_monitor',
  {
    owner: text('owner').notNull(),
    role: text('role').notNull(),
    interval: integer('interval_minutes').notNull().default(0),
    confirmed: integer('external_confirmed').notNull().default(0),
    configured: integer('configured_at'),
    checked: integer('last_check'),
    revision: text('skill_revision'),
  },
  (t) => [primaryKey({ columns: [t.owner, t.role] })],
);
export const connections = sqliteTable(
  'ieum_link',
  {
    owner: text('owner').notNull(),
    role: text('role').notNull(),
    invite: text('invite').unique(),
    until: integer('until_at'),
    session: text('session').unique(),
    expires: integer('expires'),
    seen: integer('seen'),
    pairTicket: text('pair_ticket').unique(),
    pairUntil: integer('pair_until'),
    pairHash: text('pair_hash').unique(),
    pairMark: text('pair_mark'),
    mcpHash: text('mcp_hash').unique(),
    mcpIssued: integer('mcp_issued'),
    mcpSeen: integer('mcp_seen'),
    browserWrite: integer('browser_write').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.owner, t.role] })],
);

// Account MCP calls have no browser session or per-role key. Store only the
// most recent successful operation of each type, not job IDs or contents.
export const dotsActivity = sqliteTable('ieum_dots_activity', {
  lastSetup: integer('last_setup'),
  owner: text('owner').primaryKey().notNull(),
  lastRead: integer('last_read'),
  hadJob: integer('had_job'),
  lastSubmit: integer('last_submit'),
});

// A pending consent becomes a one-time code, then a revocable delegation.
// This table is used only by the hosted Claude client on behalf of Duet.
export const duetGrants = sqliteTable(
  'ieum_duet_oauth',
  {
    requestHash: text('request_hash').primaryKey().notNull(),
    owner: text('owner').notNull(),
    client: text('client_id').notNull(),
    resource: text('resource').notNull(),
    scope: text('scope').notNull(),
    state: text('state'),
    challenge: text('challenge').notNull(),
    pendingUntil: integer('pending_until').notNull(),
    codeHash: text('code_hash').unique(),
    accessHash: text('access_hash').unique(),
    accessUntil: integer('access_until'),
    familyHash: text('family_hash').unique(),
    refreshHash: text('refresh_hash').unique(),
    issued: integer('issued'),
    refreshed: integer('refreshed'),
    seen: integer('seen'),
  },
  (t) => [index('ieum_duet_owner').on(t.owner), index('ieum_duet_expiry').on(t.pendingUntil)],
);

// Each issuer stores its own DCR records and authorizations. In particular
// the work issuer can never upgrade a status-only grant or rotate its tokens.
const museClientColumns = () => ({
  client: text('client_id').primaryKey().notNull(),
  redirects: text('redirects').notNull(),
  method: text('method').notNull(),
  secretHash: text('secret_hash'),
  canRefresh: integer('can_refresh').notNull(),
  created: integer('created').notNull(),
});
const museGrantColumns = () => ({
  requestHash: text('request_hash').primaryKey().notNull(),
  owner: text('owner').notNull(),
  client: text('client_id').notNull(),
  redirect: text('redirect_uri').notNull(),
  scope: text('scope').notNull(),
  state: text('state'),
  challenge: text('challenge').notNull(),
  pendingUntil: integer('pending_until').notNull(),
  codeHash: text('code_hash').unique(),
  accessHash: text('access_hash').unique(),
  accessUntil: integer('access_until'),
  familyHash: text('family_hash').unique(),
  refreshHash: text('refresh_hash').unique(),
  issued: integer('issued'),
  refreshed: integer('refreshed'),
  seen: integer('seen'),
});
export const museClients = sqliteTable('ieum_muse_client', museClientColumns(), (t) => [
  index('ieum_muse_created').on(t.created),
]);
export const museWorkClients = sqliteTable('ieum_muse_work_client', museClientColumns(), (t) => [
  index('ieum_muse_work_created').on(t.created),
]);
export const museTrials = sqliteTable('ieum_muse_trial', museGrantColumns(), (t) => [
  index('ieum_trial_owner').on(t.owner),
  index('ieum_trial_expiry').on(t.pendingUntil),
  index('ieum_trial_client').on(t.client),
]);
export const museWork = sqliteTable(
  'ieum_muse_work',
  {
    ...museGrantColumns(),
    lastStatus: integer('last_status'),
    lastRead: integer('last_read'),
    lastSubmit: integer('last_submit'),
  },
  (t) => [
    index('ieum_muse_work_owner').on(t.owner),
    index('ieum_muse_work_expiry').on(t.pendingUntil),
    index('ieum_muse_work_client_lookup').on(t.client),
  ],
);

// Bytes live in private R2. The ACL is per revision, scoped to a single owner's job.
export const library = sqliteTable(
  'ieum_file',
  {
    fileId: integer('file_id').primaryKey({ autoIncrement: true }),
    owner: text('owner').notNull(),
    job: integer('job_id').notNull(),
    author: text('author').notNull(),
    name: text('name').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    kind: text('kind').notNull(),
    version: integer('version').notNull(),
    previousId: integer('previous_id'),
    roles: text('roles').notNull(),
    created: integer('created_at').notNull(),
    sha256: text('sha256'),
    objectKey: text('object_key'),
    driveUrl: text('drive_url'),
    uploadId: text('upload_id').notNull().unique(),
    hasText: integer('has_text').notNull().default(0),
    notice: text('notice'),
  },
  (t) => [
    index('ieum_library_job').on(t.owner, t.job),
    uniqueIndex('ieum_file_revision').on(t.owner, t.previousId),
  ],
);
export const transfers = sqliteTable(
  'ieum_upload',
  {
    uploadId: text('upload_id').primaryKey().notNull(),
    owner: text('owner').notNull(),
    author: text('author').notNull(),
    details: text('details').notNull(),
    expires: integer('expires').notNull(),
  },
  (t) => [index('ieum_transfer_expiry').on(t.expires), index('ieum_transfer_owner').on(t.owner, t.author)],
);
export const googleDrive = sqliteTable('ieum_drive', {
  owner: text('owner').primaryKey().notNull(),
  stateHash: text('state_hash'),
  stateUntil: integer('state_until'),
  verifier: text('verifier'),
  tokenBox: text('token_box'),
  clientBox: text('client_box'),
  connected: integer('connected_at'),
});
// 원드라이브 연결(0049). 칸은 구글과 같다.
export const oneDrive = sqliteTable('ieum_onedrive', {
  owner: text('owner').primaryKey().notNull(),
  stateHash: text('state_hash'),
  stateUntil: integer('state_until'),
  verifier: text('verifier'),
  tokenBox: text('token_box'),
  clientBox: text('client_box'),
  connected: integer('connected_at'),
});

// A project may be created before any agent has been connected. The current
// revision is a single compare-and-swap aggregate including steps, capability
// grants and scope. Snapshots are private business records, never event logs.
export const projects = sqliteTable(
  'ieum_project',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    owner: text('owner').notNull(),
    request: text('request_id').notNull(),
    version: integer('version').notNull(),
    title: text('title').notNull(),
    status: text('status').notNull(),
    body: text('body').notNull(),
    change: text('change_id').notNull().unique(),
    updated: text('updated').notNull(),
  },
  (t) => [
    uniqueIndex('ieum_project_request').on(t.owner, t.request),
    index('ieum_project_list').on(t.owner, t.updated),
  ],
);
const projectRef = () => ({
  owner: text('owner').notNull(),
  project: integer('project_id').notNull(),
  version: integer('version').notNull(),
});
export const revisions = sqliteTable(
  'ieum_revision',
  {
    ...projectRef(),
    body: text('body').notNull(),
  },
  (t) => [primaryKey({ columns: [t.owner, t.project, t.version] })],
);
export const projectEvents = sqliteTable(
  'ieum_event',
  {
    ...projectRef(),
    request: text('request_id').notNull(),
    signature: text('signature').notNull(),
    action: text('action').notNull(),
    role: text('role').notNull(),
    at: text('at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.owner, t.project, t.version] }),
    uniqueIndex('ieum_event_replay').on(t.owner, t.role, t.request),
  ],
);
export const projectApprovals = sqliteTable(
  'ieum_approval',
  {
    ...projectRef(),
    digest: text('digest').notNull(),
    decision: text('decision').notNull(),
    at: text('at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.owner, t.project, t.version] })],
);
export const artifacts = sqliteTable(
  'ieum_artifact',
  {
    ...projectRef(),
    artifact: integer('artifact_id').notNull(),
    input: integer('input_version').notNull(),
    template: text('template').notNull(),
    format: text('format').notNull(),
    sha256: text('sha256').notNull(),
    size: integer('size').notNull(),
    key: text('object_key').notNull().unique(),
  },
  (t) => [primaryKey({ columns: [t.owner, t.project, t.artifact] })],
);
// One counter per role for list, and one per role and project for successful get.
// No document, title, user prompt, token, step text or network address.
export const projectChecks = sqliteTable(
  'ieum_project_check',
  {
    owner: text('owner').notNull(),
    role: text('role').notNull(),
    project: integer('project_id').notNull(),
    first: text('first_read').notNull(),
    last: text('last_read').notNull(),
    calls: integer('calls').notNull(),
  },
  (t) => [primaryKey({ columns: [t.owner, t.role, t.project] })],
);

// Only the most recent successful read of a step is needed for a submission.
// A guessed step ID or an older generation must never count as a current read.
export const stepReads = sqliteTable(
  'ieum_step_read',
  {
    owner: text('owner').notNull(),
    project: integer('project_id').notNull(),
    step: text('step_id').notNull(),
    binding: text('binding').notNull(),
    generation: integer('generation').notNull(),
    version: integer('version').notNull(),
    at: text('at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.owner, t.project, t.step] })],
);

export const debates = sqliteTable(
  'ieum_debate',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    owner: text('owner').notNull(),
    participants: text('participants').notNull(),
    turn: text('turn'),
    status: text('status').notNull(),
    version: integer('version').notNull(),
    body: text('body').notNull(),
    request: text('request_id').notNull(),
    updated: integer('updated').notNull(),
  },
  (t) => [
    uniqueIndex('ieum_debate_create').on(t.owner, t.request),
    index('ieum_debate_list').on(t.owner, t.id),
    index('ieum_debate_turn').on(t.owner, t.turn, t.updated),
  ],
);

export const debateFiles = sqliteTable(
  'ieum_debate_file',
  {
    id: integer('file_id').primaryKey({ autoIncrement: true }),
    owner: text('owner').notNull(),
    debate: integer('debate_id').notNull(),
    name: text('name').notNull(),
    size: integer('size').notNull(),
    sha: text('sha256').notNull(),
    upload: text('upload_id').notNull().unique(),
    at: integer('created_at').notNull(),
    object: text('object_key'),
    extracted: text('extracted'),
    notice: text('notice'),
    driveUrl: text('drive_url'),
    deliveries: text('deliveries'),
  },
  (t) => [index('ieum_debate_files').on(t.owner,t.debate,t.id)],
);

// Successful role reads only. No task content, authentication material or network identifiers.
export const automationChecks = sqliteTable(
  'ieum_checkin',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    owner: text('owner').notNull(),
    role: text('role').notNull(),
    at: integer('at').notNull(),
    kind: text('kind').notNull(),
    via: text('via').notNull(),
    scheduled: integer('scheduled').notNull(),
    ready: integer('ready').notNull(),
    revision: text('revision').notNull(),
  },
  (t) => [index('ieum_checkin_series').on(t.owner, t.role, t.kind, t.id)],
);

export const threads = sqliteTable('ieum_comment', {
  id: integer('comment_id').primaryKey({autoIncrement:true}),
  owner: text('owner').notNull(), scope:text('scope').notNull(), item:integer('item_id').notNull(),
  author:text('author').notNull(), target:text('target'), replyTo:integer('reply_to'), audience:text('audience').notNull(),
  body:text('text').notNull(), at:integer('at').notNull(), request:text('request_id').notNull(),
  resolved:integer('resolved_at'), resolver:text('resolved_by'),
},t=>[uniqueIndex('ieum_comment_request').on(t.owner,t.request),
  index('ieum_comment_thread').on(t.owner,t.scope,t.item,t.id),
  index('ieum_comment_mention').on(t.owner,t.target,t.resolved)]);
export const attention = sqliteTable('ieum_attention', {
  owner:text('owner').notNull(), event:text('event_id').notNull(), role:text('role').notNull(),
  scope:text('scope').notNull(), item:integer('item_id').notNull(), kind:text('kind').notNull(), ref:integer('ref'),
  at:integer('at').notNull(), seen:integer('seen'), done:integer('done'), urgent:integer('urgent').notNull().default(0),
},t=>[primaryKey({columns:[t.owner,t.event]}),index('ieum_attention_queue').on(t.owner,t.done,t.role,t.at)]);
export const collaborationMode = sqliteTable('ieum_live', {
  owner:text('owner').notNull().primaryKey(), mode:text('mode').notNull(), until:integer('until_at'),
});
export const fileReadReceipt = sqliteTable('ieum_file_read', {
  owner:text('owner').notNull(), file:integer('file_id').notNull(), role:text('role').notNull(), at:integer('at').notNull(),
  contiguous:integer('contiguous').notNull().default(0),
},t=>[primaryKey({columns:[t.owner,t.file,t.role]})]);
export const dotsSubscription = sqliteTable('ieum_dots_subscription', {
  id:text('id').notNull().primaryKey(),owner:text('owner').notNull(),binding:text('binding').notNull(),
  scope:text('scope'), target:integer('target'), box:text('box').notNull(), verified:integer('verified').notNull(),
  expires:integer('expires'),created:integer('created').notNull(),updated:integer('updated').notNull(),
},t=>[index('ieum_dots_active').on(t.owner,t.expires)]);
export const dotsDelivery = sqliteTable('ieum_dots_delivery', {
  outcome:text('outcome'),
  subscription:text('subscription').notNull(),event:text('event_id').notNull(),attempts:integer('attempts').notNull(),
  due:integer('due'),status:text('status').notNull(),updated:integer('updated').notNull(),
},t=>[primaryKey({columns:[t.subscription,t.event]})]);
export const dotsEventAttempt = sqliteTable('ieum_dots_event_attempt', {
  owner: text('owner').notNull(),
  channel: text('channel').notNull(),
  operation: text('operation').notNull(),
  started: integer('started_ms').notNull(),
  code: integer('code'),
  reason: text('reason').notNull(),
  policy: integer('policy'),
  rejectedOrigin: text('rejected_origin'),
}, t => [primaryKey({ columns: [t.owner, t.channel, t.operation] })]);
export const sentGuidance = sqliteTable('ieum_guidance', {
  owner:text('owner').notNull(),role:text('role').notNull(),via:text('via').notNull(),
  revision:text('revision').notNull(),at:integer('sent_at').notNull(),
},t=>[primaryKey({columns:[t.owner,t.role,t.via]})]);

// Strongest evidence in each recent target window survives a burst of manual reads.
export const automationWindow = sqliteTable('ieum_automation_window', {
  owner: text('owner').notNull(),
  role: text('role').notNull(),
  start: integer('configured_at').notNull(),
  minutes: integer('interval_minutes').notNull(),
  slot: integer('slot').notNull(),
  evidence: integer('evidence').notNull(),
  at: integer('at').notNull(),
}, t => [primaryKey({ columns: [t.owner, t.role, t.start, t.minutes, t.slot] })]);

// Authentication comes exclusively from the current host binding.
export const autoPolicy = sqliteTable('ieum_policy', {
  owner: text('owner').primaryKey(), settings:text('settings').notNull(),
  revision:text('revision').notNull(), changed:integer('changed').notNull(),
});
export const autoProgress = sqliteTable('ieum_progress',{
  owner:text('owner').notNull(),scope:text('scope').notNull(),item:integer('item_id').notNull(),
  role:text('role').notNull(),stage:text('stage').notNull(),at:integer('at').notNull(),via:text('via').notNull(),
},t=>[primaryKey({columns:[t.owner,t.scope,t.item,t.role,t.stage]})]);
export const autoCycle = sqliteTable('ieum_cycle',{
  id:integer('id').primaryKey({autoIncrement:true}),owner:text('owner').notNull(),
  at:integer('at').notNull(),via:text('via').notNull(),ready:integer('ready').notNull(),
  compiled:integer('compiled').notNull(),finalized:integer('finalized').notNull(),
  failed:integer('failed').notNull(),recovered:integer('recovered').notNull(),
},t=>[index('ieum_cycle_recent').on(t.owner,t.id)]);
export const autoOutput = sqliteTable('ieum_auto_output',{
  owner:text('owner').notNull(),scope:text('scope').notNull(),item:integer('item_id').notNull(),
  hash:text('digest').notNull(),at:integer('at').notNull(),kind:text('kind').notNull(),
  generated:integer('generated'),attempts:integer('attempts').notNull().default(0),due:integer('due'),
  artifact:text('artifact'),bytes:integer('bytes'),checksum:text('checksum'),touched:integer('touched').notNull(),
},t=>[primaryKey({columns:[t.owner,t.scope,t.item]})]);
export const claudeWake = sqliteTable('ieum_claude_wake',{
  owner:text('owner').primaryKey(),binding:text('binding').notNull(),box:text('box').notNull(),created:integer('created').notNull(),
});
export const claudeDelivery = sqliteTable('ieum_claude_delivery',{
  outcome:text('outcome'),
  owner:text('owner').notNull(),event:text('event_id').notNull(),binding:text('binding').notNull(),
  batch:text('batch').notNull(),attempts:integer('attempts').notNull(),due:integer('due'),
  status:text('status').notNull(),updated:integer('updated').notNull(),
},t=>[primaryKey({columns:[t.owner,t.event]}),index('ieum_claude_recent').on(t.owner,t.updated)]);

// Poll credentials are separate from browser, MCP and OAuth grants. The
// plaintext credential only leaves the server on successful owner issuance.
export const restPoll = sqliteTable('ieum_rest_poll',{
  owner:text('owner').notNull(), role:text('role').notNull(),
  digest:text('digest').notNull(), revision:text('revision').notNull(),
  issued:integer('issued_at').notNull(), test:integer('last_test'),
  last:integer('last_poll'), previous:integer('previous_poll'),
  polls:integer('polls').notNull().default(0), ready:integer('last_ready'),
  // 잠자는 연결(0056): PC가 선을 건 채 조회한 마지막 시각
  line:integer('line'),
},t=>[primaryKey({columns:[t.owner,t.role]}),uniqueIndex('ieum_rest_credential').on(t.digest)]);

// 비서 키의 다른 자리(0051): 앱의 조회 키(rest)와 PC 연결 도구의 업무 키(mcp), 그리고 멈춘 키의 이유.
export const roleKey = sqliteTable('ieum_role_key',{
  digest:text('digest').primaryKey().notNull(), owner:text('owner').notNull(), role:text('role').notNull(),
  kind:text('kind').notNull(), revision:text('revision'), issued:integer('issued_at').notNull(),
  test:integer('last_test'), last:integer('last_poll'), previous:integer('previous_poll'),
  polls:integer('polls').notNull().default(0), ready:integer('last_ready'), grace:integer('grace'), seen:integer('seen'), line:integer('line'),
  retired:integer('retired_at'), retiredBy:text('retired_by'),
},t=>[uniqueIndex('ieum_role_key_live').on(t.owner,t.role,t.kind).where(sql`retired_at IS NULL`),index('ieum_role_key_owner').on(t.owner,t.retired)]);

// Previously approved transports keep their own timing evidence; no credential
// is cloned into this table. Access is checked against the original grant.
export const nativePoll = sqliteTable('ieum_rest_native',{
  owner:text('owner').notNull(), role:text('role').notNull(), test:integer('last_test'),
  last:integer('last_poll'), previous:integer('previous_poll'),
  polls:integer('polls').notNull().default(0), ready:integer('last_ready'),
},t=>[primaryKey({columns:[t.owner,t.role]})]);

// 피클 배정 요청(0033·0034·0041·0047). 소유자가 고정한 담당·진행 방식·순서·결과물은 서버가 지킵니다.
export const planRequest = sqliteTable('ieum_plan_request',{
  id:integer('id').primaryKey({autoIncrement:true}), owner:text('owner').notNull(),
  request:text('request_id').notNull(), title:text('title').notNull(), source:text('source').notNull(),
  directive:text('directive'), roles:text('roles').notNull(), rolesLocked:integer('roles_locked').notNull().default(0),
  workflow:text('workflow'), delay:integer('delay_minutes'), dispatch:integer('dispatch').notNull().default(1),
  created:integer('created_at').notNull(), job:integer('job_id'), cancelled:integer('cancelled_at'),
  order:text('flow_order'), deliverables:text('deliverables'), report:text('report'),
},t=>[uniqueIndex('ieum_plan_request_owner_request_id_unique').on(t.owner,t.request)]);

// 파일 제작 의뢰(0041): 결과물별 담당과 상태. requested → accepted → submitted → confirmed | revision.
// file_id는 ieum_file, uploaded_by는 역할 이름 또는 owner(사용자가 대신 올림).
export const deliverable = sqliteTable('ieum_deliverable',{
  id:integer('id').primaryKey({autoIncrement:true}), owner:text('owner').notNull(), job:integer('job_id').notNull(),
  position:integer('position').notNull(), kind:text('kind').notNull(), format:text('format').notNull(),
  options:text('options').notNull().default('{}'), role:text('role').notNull(), status:text('status').notNull().default('requested'),
  eta:integer('eta'), file:integer('file_id'), fallback:text('fallback_text'), uploadedBy:text('uploaded_by'),
  note:text('note'), revision:integer('revision').notNull().default(0),
  created:integer('created_at').notNull(), updated:integer('updated_at').notNull(),
},t=>[uniqueIndex('ieum_deliverable_owner_job_id_position_unique').on(t.owner,t.job,t.position),
  index('ieum_deliverable_role').on(t.owner,t.role,t.status)]);

// 직접 업로드 주소의 시도 시각(역할별 속도 제한). 파일·키는 저장하지 않습니다.
export const deliverableUpload = sqliteTable('ieum_deliverable_upload',{
  id:integer('id').primaryKey({autoIncrement:true}), owner:text('owner').notNull(), actor:text('actor').notNull(), at:integer('at').notNull(),
},t=>[index('ieum_deliverable_upload_recent').on(t.owner,t.actor,t.at)]);

// 비서별 사용 켜기·끄기(0042). 행이 없으면 켜짐. 피클은 끌 수 없습니다.
export const ieumRoleSwitch = sqliteTable(
  'ieum_role_switch',
  {
    owner: text('owner').notNull(),
    role: text('role').notNull(),
    enabled: integer('enabled').notNull().default(1),
    updated: integer('updated').notNull(),
  },
  (t) => [primaryKey({ columns: [t.owner, t.role] })],
);
// 협업실 일시정지(0048). 행이 있으면 멈춘 상태, until이 없으면 직접 다시 시작할 때까지.
export const roomPause = sqliteTable('ieum_room_pause', {
  owner: text('owner').primaryKey(),
  since: integer('since').notNull(),
  until: integer('until'),
});
// 연결·자동 실행 테스트(0052). 비서·종류마다 한 줄, 기다리는 일과 판정은 worker/automation.js.
export const routeTest = sqliteTable(
  'ieum_route_test',
  {
    owner: text('owner').notNull(),
    role: text('role').notNull(),
    route: text('route').notNull(),
    startedAt: integer('started_at').notNull(),
    untilAt: integer('until_at').notNull(),
    way: text('way').notNull(),
    minutes: integer('minutes').notNull(),
    state: text('state').notNull().default('wait'),
    arrivedAt: integer('arrived_at'),
    result: text('result'),
    seenAt: integer('seen_at'),
  },
  (t) => [primaryKey({ columns: [t.owner, t.role, t.route] })],
);
// 휴대폰 웹 알림(0045): 발신 키 · 기기별 구독 · 이미 알린 요청 · 마지막 알림 문구.
export const pushKey = sqliteTable('ieum_push_key', {
  id: integer('id').primaryKey(),
  publicKey: text('public_key').notNull(),
  privateJwk: text('private_jwk').notNull(),
  created: integer('created').notNull(),
});
export const pushSub = sqliteTable(
  'ieum_push_sub',
  {
    owner: text('owner').notNull(),
    endpointHash: text('endpoint_hash').notNull(),
    endpoint: text('endpoint').notNull(),
    roles: text('roles').notNull(),
    label: text('label'),
    created: integer('created').notNull(),
    lastOk: integer('last_ok'),
    fails: integer('fails').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.owner, t.endpointHash] })],
);
export const pushSent = sqliteTable(
  'ieum_push_sent',
  { owner: text('owner').notNull(), eventKey: text('event_key').notNull(), at: integer('at').notNull() },
  (t) => [primaryKey({ columns: [t.owner, t.eventKey] })],
);
export const pushNote = sqliteTable('ieum_push_note', {
  owner: text('owner').primaryKey(),
  title: text('title'),
  body: text('body'),
  at: integer('at'),
});
// 비서별 사용량(0045): 일별 확인 실행 수 · 할 일이 있던 수 · 처리 수.
export const roleUsage = sqliteTable(
  'ieum_role_usage',
  {
    owner: text('owner').notNull(),
    role: text('role').notNull(),
    day: text('day').notNull(),
    checks: integer('checks').notNull().default(0),
    ready: integer('ready').notNull().default(0),
    done: integer('done').notNull().default(0),
    lastCheck: integer('last_check'),
  },
  (t) => [primaryKey({ columns: [t.owner, t.role, t.day] })],
);
// 콘텐츠 발행(0050): 게시 계정, 반복 설정, 만드는 콘텐츠, 발행안과 사진, 올릴 곳별 진행.
export const social = sqliteTable(
  'ieum_social',
  {
    owner: text('owner').notNull(),
    channel: text('channel').notNull(),
    stateHash: text('state_hash'),
    stateUntil: integer('state_until'),
    clientBox: text('client_box'),
    tokenBox: text('token_box'),
    accountId: text('account_id'),
    accountName: text('account_name'),
    connected: integer('connected_at'),
    refreshed: integer('refreshed_at'),
    expires: integer('expires_at'),
    problem: text('problem'),
  },
  (t) => [primaryKey({ columns: [t.owner, t.channel] })],
);
export const contentRule = sqliteTable('ieum_content_rule', {
  owner: text('owner').primaryKey().notNull(),
  body: text('body').notNull(),
  next: integer('next_at'),
  problem: text('problem'),
  updated: integer('updated_at').notNull(),
});
export const content = sqliteTable(
  'ieum_content',
  {
    id: integer('id').primaryKey({ autoIncrement: true }).notNull(),
    owner: text('owner').notNull(),
    requestId: text('request_id').notNull(),
    jobId: integer('job_id'),
    title: text('title').notNull(),
    body: text('body').notNull(),
    created: integer('created_at').notNull(),
    cancelled: integer('cancelled_at'),
  },
  (t) => [uniqueIndex('ieum_content_request').on(t.owner, t.requestId)],
);
export const post = sqliteTable(
  'ieum_post',
  {
    id: integer('id').primaryKey({ autoIncrement: true }).notNull(),
    owner: text('owner').notNull(),
    contentId: integer('content_id'),
    author: text('author').notNull(),
    status: text('status').notNull(),
    version: integer('version').notNull().default(1),
    texts: text('texts').notNull(),
    channels: text('channels').notNull(),
    aiLabel: integer('ai_label').notNull().default(1),
    note: text('note'),
    seen: integer('seen'),
    publishAt: integer('publish_at'),
    approvedBy: text('approved_by'),
    approvedAt: integer('approved_at'),
    created: integer('created_at').notNull(),
    updated: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('ieum_post_content').on(t.contentId), index('ieum_post_owner').on(t.owner, t.status)],
);
export const postImage = sqliteTable(
  'ieum_post_image',
  {
    id: integer('id').primaryKey({ autoIncrement: true }).notNull(),
    owner: text('owner').notNull(),
    postId: integer('post_id').notNull(),
    position: integer('position').notNull(),
    fileId: integer('file_id'),
    objectKey: text('object_key').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    alt: text('alt'),
    publicKey: text('public_key'),
    publicUntil: integer('public_until'),
  },
  (t) => [index('ieum_post_image_post').on(t.postId, t.position), uniqueIndex('ieum_post_image_public').on(t.publicKey)],
);
export const postTarget = sqliteTable(
  'ieum_post_target',
  {
    postId: integer('post_id').notNull(),
    channel: text('channel').notNull(),
    owner: text('owner').notNull(),
    status: text('status').notNull(),
    container: text('container'),
    attempts: integer('attempts').notNull().default(0),
    next: integer('next_at').notNull().default(0),
    lock: integer('lock_until'),
    remoteId: text('remote_id'),
    url: text('url'),
    error: text('error'),
    done: integer('done_at'),
    reaction: text('reaction'),
    reactionAt: integer('reaction_at'),
  },
  (t) => [primaryKey({ columns: [t.postId, t.channel] }), index('ieum_post_target_due').on(t.status, t.next)],
);
export const noteField = sqliteTable(
  'ieum_note_field',
  {
    owner: text('owner').notNull(),
    jobId: integer('job_id').notNull(),
    field: text('field').notNull(),
    at: integer('at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.owner, t.jobId] })],
);
export const knowledge = sqliteTable(
  'ieum_knowledge',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    owner: text('owner').notNull(),
    source: text('source').notNull(),
    ref: text('ref').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    off: integer('off').notNull().default(0),
    at: integer('at').notNull(),
  },
  (t) => [uniqueIndex('ieum_knowledge_ref').on(t.owner, t.source, t.ref)],
);
export const knowledgeUse = sqliteTable(
  'ieum_knowledge_use',
  {
    owner: text('owner').notNull(),
    jobId: integer('job_id').notNull(),
    noteId: integer('note_id').notNull(),
    part: integer('part').notNull().default(0),
    at: integer('at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.owner, t.jobId, t.noteId] })],
);
export const manage = sqliteTable(
  'ieum_manage',
  {
    id: integer('id').primaryKey({ autoIncrement: true }).notNull(),
    owner: text('owner').notNull(),
    scope: text('scope').notNull(),
    itemId: integer('item_id').notNull(),
    kind: text('kind').notNull(),
    role: text('role'),
    target: text('target'),
    actor: text('actor').notNull(),
    reason: text('reason'),
    body: text('body'),
    eventKey: text('event_key').notNull(),
    at: integer('at').notNull(),
    undone: integer('undone_at'),
  },
  (t) => [uniqueIndex('ieum_manage_event').on(t.owner, t.eventKey), index('ieum_manage_item').on(t.owner, t.scope, t.itemId, t.at)],
);
