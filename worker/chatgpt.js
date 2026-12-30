// ChatGPT 전용 기능: 도구 표시 문구, 대화 안 현황판(MCP Apps), 대화 파일 바로 올리기(openai/fileParams).
// Sites 설치본의 /mcp에서 모두 쓰고, 다른 설치본에서는 닷츠 역할로 승인한 앱이 표시 문구와 결과 올리기만 쓴다.
const chatgptBoardUri = 'ui://ieum/board-v1.html';
const chatgptViewType = 'text/html;profile=mcp-app';
// 이름 → [보이는 이름, 실행 중, 끝난 뒤]. 문구는 64자 이하.
const chatgptLabels = {
  ieum_board: ['업무 현황 보기', '업무 현황을 모으는 중', '업무 현황을 가져왔습니다'],
  ieum_upload: ['업무 자료 올리기', '자료를 올리는 중', '자료 올리기를 마쳤습니다'],
  ieum_upload_dots: ['닷츠 결과 파일 올리기', '결과 파일을 올리는 중', '결과 파일 올리기를 마쳤습니다'],
  ieum_cycle: ['협업 한 번 점검', '밀린 업무를 점검하는 중', '점검을 마쳤습니다'],
  ieum_checkin_dots: ['닷츠 할 일 확인', '닷츠 할 일을 확인하는 중', '할 일을 확인했습니다'],
  ieum_thread_dots: ['닷츠 댓글', '댓글을 확인하는 중', '댓글을 확인했습니다'],
  ieum_read_dots: ['닷츠 자료 읽기', '자료를 읽는 중', '자료를 읽었습니다'],
  ieum_debate_dots: ['닷츠 토론 참여', '토론을 확인하는 중', '토론을 확인했습니다'],
  ieum_project_dots: ['닷츠 문서 파일 만들기 단계', '제작 단계를 확인하는 중', '제작 단계를 확인했습니다'],
  ieum_files: ['공동 자료실', '자료실을 확인하는 중', '자료실을 확인했습니다'],
  ieum_files_dots: ['닷츠 업무 파일', '업무 파일을 확인하는 중', '업무 파일을 확인했습니다'],
  ieum_setup: ['연결 방법과 상태', '연결 상태를 확인하는 중', '연결 상태를 확인했습니다'],
  ieum_list: ['업무 목록', '업무 목록을 가져오는 중', '업무 목록을 가져왔습니다'],
  ieum_get: ['업무 한 건 자세히', '업무를 여는 중', '업무를 열었습니다'],
  ieum_create: ['새 업무 맡기기', '업무를 등록하는 중', '업무 등록을 마쳤습니다'],
  ieum_request_report: ['최종 보고 요청', '보고 요청을 처리하는 중', '보고 요청을 처리했습니다'],
  ieum_review: ['보고 확인·수정 요청', '검토 결과를 저장하는 중', '검토 결과를 저장했습니다'],
  ieum_next_dots: ['닷츠 다음 업무', '닷츠 업무를 가져오는 중', '닷츠 업무를 확인했습니다'],
  ieum_submit_dots: ['닷츠 결과 제출', '결과를 제출하는 중', '제출 처리를 마쳤습니다'],
  ieum_finalize: ['최종 보고 저장', '최종 보고를 저장하는 중', '최종 보고 처리를 마쳤습니다'],
  ieum_status: ['닷츠 연결 상태', '연결 상태를 확인하는 중', '연결 상태를 확인했습니다'],
  ieum_skill: ['닷츠 업무 지침', '지침을 가져오는 중', '지침을 가져왔습니다'],
};
function chatgptTool(t) {
  const label = chatgptLabels[t.name];
  if (!label) return t;
  return { ...t, title: label[0],
    _meta: { ...t._meta, 'openai/toolInvocation/invoking': label[1], 'openai/toolInvocation/invoked': label[2] } };
}

// 도구 목록을 만들 때 부르므로(이 파일의 상수보다 먼저) 상수를 쓰지 않고 함수 안에서 값을 정한다.
function chatgptTools() {
  const view = 'ui://ieum/board-v1.html';
  const type = (name, extra) => ({ type: name, ...extra });
  const tones = ['working', 'ready', 'review', 'trouble'];
  const board = tool(
    'ieum_board',
    '진행 중인 이음 업무를 대화 안 화면으로 보여 줍니다. 사용자가 이음 업무 현황이나 진행 상황을 보고 싶어 할 때 사용하세요. 업무를 바꾸지 않으며 원문과 결과 본문은 포함하지 않습니다.',
  );
  board.outputSchema = type('object', {
    properties: {
      room: type('string'),
      updated: type('integer'),
      counts: type('object', { properties: Object.fromEntries(tones.map((k) => [k, type('integer')])), required: tones }),
      jobs: type('array', { items: type('object', {
        properties: { id: type('integer'), title: type('string'), status: type('string'), tone: type('string', { enum: tones }),
          waiting: type('array', { items: type('string') }) },
        required: ['id', 'title', 'status', 'tone', 'waiting'],
      }) }),
      more: type('integer'),
    },
    required: ['room', 'updated', 'counts', 'jobs', 'more'],
  });
  // openai/outputTemplate은 ChatGPT가 함께 받는 같은 뜻의 이름이다.
  board._meta = { ui: { resourceUri: view }, 'openai/outputTemplate': view };
  const upload = (name, description, properties) => {
    const t = tool(name, description, {
      file: {
        type: 'object',
        description: 'ChatGPT 대화에 있는 파일. ChatGPT가 채웁니다.',
        properties: { download_url: { type: 'string' }, file_id: { type: 'string' }, mime_type: { type: 'string' }, file_name: { type: 'string' } },
        required: ['download_url', 'file_id'],
        additionalProperties: false,
      },
      id: { ...num, description: '이음 업무 번호' },
      name: { ...str, maxLength: 160, description: '저장할 파일 이름. 생략하면 원래 이름' },
      previous_id: { ...num, description: '새 버전으로 올릴 때 이전 파일 번호' },
      roles: { type: 'array', items: { type: 'string', enum: roles }, maxItems: roles.length, uniqueItems: true, description: '함께 볼 담당' },
      ...properties,
    }, ['file', 'id'], false);
    t._meta = { 'openai/fileParams': ['file'] };
    return t;
  };
  return [
    board,
    upload('ieum_upload',
      'ChatGPT 대화에 있는 파일이나 그림을 이음 업무의 자료로 올립니다. 소유자가 요청한 업무에만 사용하세요. roles를 생략하면 비서에게 보이지 않으니 누구와 함께 볼지 먼저 확인하세요. 파일 하나에 8MiB까지.', {}),
    upload('ieum_upload_dots',
      '닷츠가 만든 그림이나 문서 파일을 배정된 이음 업무의 결과로 올립니다. 올린 뒤 ieum_files_dots의 submit으로 제출을 확정하세요. 파일 하나에 8MiB까지.',
      { deliverable_id: { ...num, description: '결과물 번호(brief.deliverables[].id)' } }),
  ];
}

// ---- 현황판 ----
const chatgptTone = {
  '문제 발생': 'trouble', '지연': 'trouble', '취합 대기': 'ready', '결과보고 문서 대기': 'ready', '확인 대기': 'review', '진행 중': 'working',
};
async function chatgptBoard(db, req, env, args) {
  ensure(args && typeof args === 'object' && !Array.isArray(args) && !Object.keys(args).length, 400, '현황판에는 입력 항목이 없습니다.');
  const { jobs } = await invoke(db, req, 'ieum_list', {}, env);
  // 완료했거나 수정 요청으로 새 업무가 열린 것은 뺀다.
  const open = jobs
    .map((j) => ({ id: j.id, title: j.title, status: j.status, tone: chatgptTone[j.status], waiting: j.pending.map((k) => roleNames[k]) }))
    .filter((j) => j.tone);
  const counts = { working: 0, ready: 0, review: 0, trouble: 0 };
  for (const j of open) counts[j.tone]++;
  // 손이 필요한 것부터 보여 준다.
  const order = ['trouble', 'review', 'ready', 'working'];
  open.sort((a, b) => order.indexOf(a.tone) - order.indexOf(b.tone) || b.id - a.id);
  const shown = open.slice(0, 8);
  return { room: new URL('/room', req.url).href, updated: stamp(), counts, jobs: shown, more: open.length - shown.length };
}
// 화면을 못 그리는 앱과 모델이 읽는 글.
function chatgptBoardText(out) {
  const c = out.counts;
  return [
    `이음 업무 현황 · 진행 ${c.working} · 보고 차례 ${c.ready} · 확인 대기 ${c.review} · 문제 ${c.trouble}`,
    ...out.jobs.map((j) => `#${j.id} ${j.title} · ${j.status}${j.waiting.length ? ' · 기다리는 담당 ' + j.waiting.join(', ') : ''}`),
    ...(out.more ? [`그 밖에 ${out.more}건`] : []),
    '협업실 ' + out.room,
  ].join('\n');
}
function chatgptResource(method, params, req) {
  if (method === 'resources/templates/list') return { result: { resourceTemplates: [] } };
  if (method === 'resources/list')
    return { result: { resources: [{ uri: chatgptBoardUri, name: 'ieum-board', title: '이음 업무 현황', mimeType: chatgptViewType }] } };
  if (params?.uri !== chatgptBoardUri) return { error: { code: -32002, message: 'Resource not found' } };
  return { result: { contents: [{
    uri: chatgptBoardUri, mimeType: chatgptViewType, text: chatgptBoardHtml,
    _meta: { ui: { prefersBorder: true, domain: new URL(req.url).origin, csp: { connectDomains: [], resourceDomains: [] } } },
  }] } };
}

// ---- 대화 파일 바로 올리기 ----
// 파일 주소는 모델이 넘기는 값이므로 ChatGPT 파일 서버만 허용한다. 다른 주소를 이음이 대신 열어 주지 않는다.
function chatgptFileUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Issue(400, 'ChatGPT 대화의 파일을 선택하세요.');
  }
  ensure(
    url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      /(?:^|\.)(?:oaiusercontent\.com|chatgpt\.com|openai\.com)$/.test(url.hostname),
    400, 'ChatGPT 대화의 파일만 올릴 수 있습니다. 파일을 대화에 첨부한 뒤 다시 요청하세요.');
  return url;
}
const chatgptFileRetry = 'ChatGPT에서 파일을 받지 못했습니다. 파일을 대화에 첨부한 뒤 다시 요청하세요.';
const chatgptFileLarge = '빈 파일은 제외하고 8MiB 이하로 올리세요.';
async function chatgptDownload(value) {
  let url = chatgptFileUrl(value);
  try {
    const signal = AbortSignal.timeout(30000);
    for (let hop = 0; hop < 4; hop++) {
      const res = await fetch(url.href, { redirect: 'manual', signal });
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        url = chatgptFileUrl(new URL(res.headers.get('location') || '', url).href);
        continue;
      }
      ensure(res.ok && res.body, 502, chatgptFileRetry);
      ensure(!(Number(res.headers.get('content-length')) > fileSizeLimit), 400, chatgptFileLarge);
      const parts = [], reader = res.body.getReader();
      let size = 0;
      for (;;) {
        const { done, value: part } = await reader.read();
        if (done) break;
        size += part.byteLength;
        if (size > fileSizeLimit) {
          await reader.cancel();
          throw new Issue(400, chatgptFileLarge);
        }
        parts.push(part);
      }
      ensure(size, 400, chatgptFileLarge);
      const bytes = new Uint8Array(size);
      let at = 0;
      for (const part of parts) {
        bytes.set(part, at);
        at += part.byteLength;
      }
      return bytes;
    }
  } catch (e) {
    // 서명된 파일 주소가 오류 문구에 섞여 나가지 않게 한다.
    if (e instanceof Issue) throw e;
  }
  throw new Issue(502, chatgptFileRetry);
}
function chatgptFileName(name, file) {
  if (name !== undefined) return name;
  let own = (typeof file.file_name === 'string' ? file.file_name : '')
    .replace(/[\\/\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069:*?"<>|]/g, '_').trim();
  const ext = own.includes('.') ? own.slice(own.lastIndexOf('.') + 1).toLowerCase() : '';
  if (!Object.hasOwn(libraryTypes, ext)) {
    const mime = String(file.mime_type || '').split(';')[0].trim();
    const known = Object.keys(libraryTypes).find((k) => libraryTypes[k] === mime);
    if (known) own = (own || 'ChatGPT 파일') + '.' + known;
  }
  // 확장자를 남기고 길이를 맞춘다.
  return own.length <= 160 ? own : own.slice(0, 150) + own.slice(own.lastIndexOf('.')).slice(0, 10);
}
async function chatgptUpload(env, user, args, dots) {
  const allowed = ['file', 'id', 'name', 'previous_id', 'roles', ...(dots ? ['deliverable_id'] : [])];
  ensure(args && typeof args === 'object' && !Array.isArray(args) && Object.keys(args).every((k) => allowed.includes(k)), 400, '올리기 입력 항목을 확인하세요.');
  const { file, ...rest } = args;
  ensure(file && typeof file === 'object' && !Array.isArray(file) && typeof file.download_url === 'string' &&
    typeof file.file_id === 'string' && file.file_id.length > 0 && file.file_id.length <= 512, 400, 'ChatGPT 대화의 파일을 선택하세요.');
  const data = { ...rest, name: chatgptFileName(args.name, file), kind: dots ? 'result' : 'source' };
  // 같은 파일을 다시 부르면 처음 저장한 것을 돌려준다.
  const same = [user.owner, user.role, file.file_id, args.id, data.name, args.deliverable_id ?? null, args.previous_id ?? null];
  const uploadId = (await hash(JSON.stringify(['chatgpt', ...same]))).slice(0, 40);
  let out = await knownUpload(env, user, uploadId);
  if (!out) {
    chatgptFileUrl(file.download_url);
    // 권한·이름·형식은 파일을 받기 전에 확인한다.
    const plan = await filePlan(env.DB, user, { ...data, size: 1 });
    const bytes = await chatgptDownload(file.download_url);
    if (libraryImageHead[plan.mime])
      ensure(libraryImageMatch(plan.mime, bytes), 400, '그림 형식과 파일 내용이 다릅니다. 파일을 다시 첨부하세요.');
    out = await commitFile(env, user, { ...data, size: bytes.byteLength, flowVersion: plan.flowVersion }, bytes, uploadId);
  }
  const { file_id } = out.file;
  const part = args.deliverable_id ? ',deliverable_id:' + args.deliverable_id : '';
  return { ...out, next: dots
    ? `아직 제출 전입니다. ieum_files_dots({op:'submit',id:${args.id},file_id:${file_id}${part}})로 확정하세요. 순차 업무는 version과 handoff도 넣으세요.`
    : out.file.roles.length ? '선택한 담당이 이 자료를 볼 수 있습니다.'
      : `아직 어느 비서에게도 보이지 않습니다. 함께 볼 담당을 정하면 ieum_files({op:'share',file_id:${file_id},roles})로 공유하세요.` };
}

// ---- 화면 도구(WebMCP) ----
// ChatGPT 데스크톱 앱의 내장 브라우저로 협업실을 열어 두면, 플러그인 없이 이 도구를 쓴다. 화면이 닫히면 사라진다.
// 권한은 /mcp와 같다. 보고 검토처럼 소유자가 정할 일은 화면에서 직접 누르도록 뺀다.
const chatgptPageTools = ['ieum_board', 'ieum_create', 'ieum_get', 'ieum_checkin_dots', 'ieum_next_dots', 'ieum_read_dots', 'ieum_files_dots',
  'ieum_thread_dots', 'ieum_submit_dots', 'ieum_debate_dots', 'ieum_project_dots'];
const dotsScreenStatusTool = 'ieum_dots_screen_status';
const dotsScreenStatusTitle = '닷츠 구독 상태 확인';
const screenNoArgs = { type: 'object', properties: {}, additionalProperties: false };
async function chatgptPage(db, req, data, env) {
  const { owner } = viewer(req);
  const workspace = req.headers.get('X-Ieum-Workspace');
  if (workspace !== null)
    ensure(workspace === await hash('ieum-compose-v1/' + new URL(req.url).origin + '/' + owner),
      401, '이 협업실을 열었던 계정으로 다시 로그인하세요.');
  if (data.name === undefined) {
    const pageTools = tools.filter((t) => chatgptPageTools.includes(t.name)).map((t) => ({
      name: t.name, title: chatgptLabels[t.name][0],
      description: t.name === 'ieum_checkin_dots'
        ? '열린 이음 화면에서 닷츠의 현재 업무와 토론 차례를 수동으로 확인합니다. 빈 입력으로 호출하세요. 앱 예약이나 이벤트 수신으로 기록되지 않습니다.'
        : t.description,
      inputSchema: t.name === 'ieum_checkin_dots' ? screenNoArgs : t.inputSchema,
      read: t.annotations.readOnlyHint === true,
    }));
    pageTools.push({ name: dotsScreenStatusTool, title: dotsScreenStatusTitle, read: true, inputSchema: screenNoArgs,
      description: '열린 이음 화면에서 닷츠의 MCP Events 등록·전달 상태를 확인합니다. 업무를 읽거나 실행하지 않으며 구독과 예약을 바꾸지 않습니다.' });
    return json({ tools: pageTools });
  }
  const args = data.args === undefined ? {} : data.args;
  ensure(args && typeof args === 'object' && !Array.isArray(args), 400, '도구 입력은 객체여야 합니다.');
  if (data.name === dotsScreenStatusTool || data.name === 'ieum_checkin_dots')
    ensure(Object.keys(args).length === 0, 400, '화면에서 닷츠를 확인할 때는 입력 항목을 넣지 마세요.');
  if (data.name === dotsScreenStatusTool) {
    const [dots, check] = await Promise.all([
      liveDotsStatus(env, owner),
      first(db, "SELECT max(at) AS at FROM ieum_checkin WHERE owner=? AND role='dots' AND kind='integrated' AND via='webmcp'", owner),
    ]);
    const latest = dots.attempts?.find(a => a.channel === 'account' && a.operation === 'subscribe');
    return json({ ok: true, text: JSON.stringify({
      channel: 'webmcp',
      event: 'ieum.attention',
      server_ready: dots.ready,
      active_account_subscriptions: dots.account.active,
      last_registration: latest ? { at_ms: latest.at_ms, reason: latest.reason, code: latest.code } : null,
      last_delivery_accepted_at: dots.account.last_accepted,
      last_screen_check_at: check?.at ?? null,
      note: '구독과 전달 접수만으로 앱의 자동 실행을 확인할 수 없습니다. 실제 실행은 닷츠 앱 기록을 확인하세요.',
    }) });
  }
  ensure(chatgptPageTools.includes(data.name), 400, '이 화면에서 쓸 수 없는 도구입니다.');
  const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: data.name, arguments: args } };
  const { result } = await (await mcp(db, req, call, env, true)).json();
  const text = result.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  return json({ ok: !result.isError, text: result.content.some((c) => c.type === 'image') ? text + '\n그림은 협업실 화면에서 확인하세요.' : text });
}

// 연결 안내(ieum_setup)에 붙는 ChatGPT 기능 상태. 비밀값은 준비 여부만 알린다.
function chatgptFeatures(env) {
  return {
    board_tool: 'ieum_board',
    upload_tools: ['ieum_upload', 'ieum_upload_dots'],
    events: { ready: dotsEventsReady(env), setup: chatgptSite.events.do },
    schedule: { where: chatgptSite.schedule.do, text: chatgptSite.schedule.text },
  };
}
