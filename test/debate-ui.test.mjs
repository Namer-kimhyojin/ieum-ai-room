import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = (path) => readFileSync(path, 'utf8');
const rules = runInNewContext(read('shared/debate.js') + '; debateRules', { structuredClone });
const src = [
  read('shared/debate.js'),
  'const GUIDE=' + read('shared/guide.json') + ', PROMPTS={};',
  read('ui/rich.js'),
  read('ui/files.js'),
  read('ui/debate-files.js'),
  read('ui/debate.js'),
  read('ui/app.js'),
].join('\n;\n');
const args = {
  title: '<제목>',
  goal: '공통 기준',
  participants: ['pickle', 'duet', 'muse'],
  rounds: 1,
  options: ['오전', '오후'],
};
const report = {
  summary: '종합',
  agreement: '동의',
  dissent: '소수 의견',
  pending: '미정',
  recommendation: '권고',
};
function initial() {
  return { ...rules.create('owner', args, 100), id: 1, version: 1, updated: 100, files: [] };
}
function post(room, actor, a) {
  return {
    ...rules.apply(room, actor, a, room.updated + 1),
    version: room.version + 1,
    updated: room.updated + 1,
  };
}

// The UI uses its regular #debate route and event dispatcher in a local, isolated VM.
async function workspace(actor = 'owner', room, clipboard) {
  const nodes = new Map(),
    calls = [],
    handlers = {},
    downloads = [];
  const owner = actor === 'owner';
  const state = { role: actor, agents: [], jobs: [], compose_workspace: owner ? 'workspace' : undefined };
  const fixture = { room, calls, downloads };
  function node(id) {
    if (!nodes.has(id))
      nodes.set(id, {
        id,
        innerHTML: '',
        value: '',
        dataset: {},
        open: false,
        addEventListener() {},
        removeAttribute() {},
        focus() {},
        scrollIntoView() {},
        showModal() {
          this.open = true;
        },
        close() {
          this.open = false;
        },
      });
    return nodes.get(id);
  }
  const ctx = {
    navigator: clipboard ? { clipboard: { writeText: (text) => clipboard.push(text) } } : {},
    crypto,
    URLSearchParams,
    structuredClone,
    Blob,
    Response,
    TextEncoder,
    TextDecoder,
    URL: {
      createObjectURL(blob) {
        downloads.push(blob);
        return 'blob:mock';
      },
      revokeObjectURL() {},
    },
    location: new URL((owner ? '/room' : '/agent') + '#debate', 'https://example.test'),
    document: {
      querySelector: node,
      querySelectorAll: () => [],
      addEventListener(k, fn) {
        handlers[k] = fn;
      },
      createElement: () => ({ click() {}, remove() {} }),
      body: { append() {} },
    },
    window: { addEventListener() {} },
    setTimeout() {},
    clearTimeout() {},
    setInterval() {},
    fetch: async (path, opts) => {
      if (path === '/api/state') return Response.json(state);
      if (path === '/role-api/check') return Response.json({ status: 'approved' });
      if (path === '/role-api/rpc')
        return Response.json({ result: { content: [{ text: JSON.stringify(state) }] } });
      assert.equal(path, owner ? '/api/debate' : '/role-api/debate');
      const a = JSON.parse(opts.body);
      calls.push(a);
      if (a.action === 'list')
        return Response.json({ rooms: fixture.room ? [fixture.room] : [], next: null });
      if (a.action === 'get') return Response.json(fixture.room);
      if (fixture.interrupted) {
        fixture.interrupted = false;
        throw Error('응답 누락');
      }
      assert.ok(a.request_id);
      assert.equal(a.role, undefined);
      if (a.action === 'create') fixture.room = { ...initial(), ...rules.create(actor, a, 100) };
      else {
        assert.equal(a.version, fixture.room.version);
        fixture.room = post(fixture.room, actor, a);
      }
      return Response.json(fixture.room);
    },
  };
  await runInNewContext(src, ctx);
  fixture.click = (value, id = 1, version = fixture.room?.version) =>
    ctx.click({ dataset: { action: 'debate-op', value, id: String(id), version: String(version) } });
  fixture.input = (key, value) => {
    const el = node('#dt-' + key);
    el.dataset = { draft: key };
    el.type = typeof value === 'boolean' ? 'checkbox' : 'text';
    el.checked = value === true;
    el.value = String(value);
    handlers.input({ target: el });
  };
  fixture.html = () => node('#root').innerHTML;
  fixture.modal = () => node('#modal').innerHTML;
  fixture.text = (id) => node(id).textContent;
  assert.match(fixture.html(), /id="discussion"/);
  if (room) await fixture.click('open');
  return fixture;
}

test('owner starts a room after consent, recovers a missing response and keeps a note through refresh', async () => {
  const f = await workspace();
  assert.match(f.html(), /자세히 의논하기/);
  await f.click('new');
  f.input('title', '시민 교육');
  f.input('goal', '<검토>');
  f.input('mode', 'review');
  f.input('rounds', '2');
  f.input('moderated', false);
  f.input('consent', true);
  f.input('include-muse', false);
  f.input('include-gemini', false);
  f.input('include-grok', false);
  await assert.rejects(f.click('create'), /동의/);
  f.input('consent', true);
  f.interrupted = true;
  await assert.rejects(f.click('create'), /응답 누락/);
  await f.click('create');
  assert.equal(f.calls.at(-1).request_id, f.calls.at(-2).request_id);
  assert.deepEqual(f.calls.at(-1).participants, ['pickle', 'duet', 'dots']);
  assert.equal(f.calls.at(-1).rounds, 2);
  assert.equal(f.calls.at(-1).moderated, false);
  assert.match(f.html(), /상호 검증/);
  assert.match(f.html(), /&lt;검토&gt;/);
  assert.doesNotMatch(f.html(), /data-value="speak"/);
  f.input('text', '새 의견 </textarea>');
  f.input('target', 'dots');
  f.room = post(f.room, 'duet', { action: 'speak', text: '<첫 발언>' });
  await f.click('refresh');
  assert.match(f.html(), /새 의견 &lt;\/textarea&gt;/);
  assert.match(f.html(), /질문 보내기/);
  await f.click('reply', 1);
  await f.click('note');
  assert.equal(f.calls.at(-1).reply_to, 1);
  assert.equal(f.room.focus, 'dots');
  await f.click('pause');
  assert.match(f.html(), /data-value="resume"[^>]*>.*?토론 이어서 하기/s);
  assert.doesNotMatch(f.html(), /data-value="note"/);
  await f.click('resume');
  await f.click('stop');
  assert.equal(f.room.status, 'open');
  assert.match(f.modal(), /토론 중단 확인/);
  await f.click('confirm-stop');
  assert.equal(f.room.status, 'stopped');
});

test('participants can vote out of turn, answer directed questions and see only their controls', async () => {
  const f = await workspace('muse', initial());
  assert.doesNotMatch(f.html(), /data-value="(?:pause|speak|note|conclude|file-share)"/);
  f.input('choice', '0');
  f.input('score', '4');
  f.input('reason', '가까운 장소');
  await f.click('vote');
  assert.equal(f.room.votes.muse.choice, 0);
  assert.match(f.html(), /평균 4.0점/);
  f.room = post(f.room, 'owner', { action: 'note', target: 'muse', text: '왜 그런가요?' });
  await f.click('refresh');
  assert.match(f.html(), /답변 등록/);
  assert.doesNotMatch(f.html(), /id="dt-target"/);
  f.input('text', '이동이 편합니다.');
  await f.click('speak');
  assert.equal(f.room.messages.at(-1).reply_to, 2);
  assert.equal(f.room.turn, 'duet');
});

test('긴 발언은 요약만 보이고 펼쳐 본다. 짧은 발언과 진행 글은 그대로다', async () => {
  const f = await workspace('muse', initial());
  const long = '### 요약\n가까운 장소가 좋습니다.\n\n### 근거\n' + '이동 시간과 비용을 따져 보았습니다. '.repeat(50);
  f.room = post(f.room, 'owner', { action: 'note', target: 'muse', text: '왜 그런가요?' });
  await f.click('refresh');
  f.input('text', long);
  await f.click('speak');
  const said = f.html();
  assert.match(said, /가까운 장소가 좋습니다\.<\/p><details class="jb-more"><summary>요약입니다\. 전체 발언 펼치기<\/summary>/);
  assert.equal(said.split('<details class="jb-more">').length, 2, '짧은 질문은 접지 않는다');
});

test('Pickle finishes the discussion, minutes include dissent and handoffs are owner-only', async () => {
  let room = initial();
  for (const actor of ['duet', 'muse']) room = post(room, actor, { action: 'speak', text: '근거 ' + actor });
  const f = await workspace('pickle', room);
  assert.match(f.html(), /최종 보고 작성/);
  await assert.rejects(f.click('conclude'), /토론 요약/);
  for (const [key, value] of Object.entries(report)) f.input(key, value);
  await f.click('conclude');
  await f.click('confirm-conclude');
  assert.match(f.html(), /반대·소수 의견/);
  assert.doesNotMatch(f.html(), /업무로 만들기|문서 파일 만들기로/);
  const g = await workspace('owner', f.room);
  assert.match(g.html(), /업무로 만들기/);
  const linked = (await workspace('owner', { ...f.room, job_id: 41 })).html();
  assert.match(linked, /data-value="linked"[^>]*>(?:(?!<\/button>).)*연결 업무 #41 열기/s, '만든 업무를 눌러 바로 연다');
  assert.doesNotMatch(linked, /업무로 만들기/);
  assert.match(g.html(), /문서 파일 만들기로 가져가기/);
  assert.doesNotMatch(g.html(), /문서 제작/, '소유자 화면에는 옛 이름이 없다');
  await g.click('minutes');
  const txt = await g.downloads[0].text();
  assert.match(txt, /근거 duet/);
  assert.match(txt, /소수 의견/);
});

test('토론 방식 일곱 가지별로 개설 미리보기와 피클의 최종 보고 양식, 회의록을 맞춘다', async () => {
  const setup=await workspace();
  await setup.click('new');
  assert.match(setup.html(),/dt-decision-preview/);
  for(const mode of Object.keys(rules.modes)){
    setup.input('mode',mode);
    let d={...initial(),mode};
    for(const actor of ['duet','muse'])d=post(d,actor,{action:'speak',text:'발언 · '+actor});
    const expected=rules.conclusion(d);
    const f=await workspace('pickle',d);
    assert.ok(f.html().includes(expected.title));
    for (const [key,label] of Object.entries(expected.labels)){
      assert.ok(f.html().includes(label));
      assert.ok(f.html().includes(expected.questions[key]));
      f.input(key,report[key]);
    }
    await f.click('conclude');
    await f.click('confirm-conclude');
    await f.click('minutes');
    const text=await f.downloads[0].text();
    assert.ok(text.includes(expected.title));
    assert.ok(text.includes(expected.caution));
    assert.ok(text.includes(expected.labels.recommendation));
  }
});

test('발언 순서는 고르지 않는다. 토론 방식·발언 방식과 어긋나는 선택지를 두지 않는다', async () => {
  const f = await workspace();
  await f.click('new');
  assert.match(f.html(), /<legend>말하는 방식<\/legend>/);
  assert.doesNotMatch(f.html(), /발언 순서|dt-order/);
  assert.match(f.html(), /‘차례대로’는 참여자 목록 순서로 한 명씩 말합니다/);
  // 예전 버전에서 만든 토론에 순서 항목이 남아 있어도 화면에 나오지 않는다.
  const old = { ...rules.create('owner', { ...args, moderated: true, delegate: true, delegate_items: ['mode'] }, 100),
    id: 1, version: 1, updated: 100, files: [] };
  old.delegated = ['mode', 'order'];
  for (const actor of ['owner', 'pickle']) {
    const html = (await workspace(actor, old)).html();
    assert.doesNotMatch(html, /발언 순서|undefined/);
  }
  assert.doesNotMatch(rules.guide(old, 'pickle'), /order|undefined/);
});

test('새 토론에서 피클이 시작하고 질문으로 동료 답변을 받은 뒤 라운드를 정리한다', async () => {
  const owner = await workspace();
  await owner.click('new');
  assert.match(owner.html(), /id="dt-moderated"[^>]*checked/);
  owner.input('title', '공동 검토');
  owner.input('goal', '공통 쟁점 정리');
  owner.input('include-dots', false);
  owner.input('include-gemini', false);
  owner.input('include-grok', false);
  owner.input('rounds', '2');
  owner.input('consent', true);
  await owner.click('create');
  assert.equal(owner.calls.at(-1).moderated, true);
  assert.match(owner.html(), /지금은 피클 차례/);
  assert.match(owner.html(), /주제와 자료를 소개하고 첫 질문을 던집니다/);
  assert.doesNotMatch(owner.html(), /data-value="moderate"/);
  await owner.click('prompt');
  assert.match(owner.modal(), /ieum_read\(action/);
  assert.match(owner.modal(), /ieum_debate/);
  assert.match(owner.modal(), /file\.read_args/);
  assert.match(owner.modal(), /conclusion\.questions/);
  assert.match(owner.modal(), /moderate/);
  await owner.click('list');
  assert.match(owner.html(), /지금은 피클 차례<\/b> 주제와 자료를 소개하고 첫 질문을 던집니다/);
  const f = await workspace('pickle', owner.room);
  assert.match(f.html(), /진행 발언 쓰기/);
  assert.doesNotMatch(f.html(), /data-value="speak"/);
  const before = f.calls.length;
  await f.click('speak');
  assert.equal(f.calls.length, before);
  f.input('text', '찬성 쪽의 근거는 무엇인가요?');
  f.input('target', 'muse');
  await f.click('moderate');
  assert.equal(f.room.messages.at(-1).kind, 'moderation');
  assert.equal(f.room.messages.at(-1).stage, 'opening');
  assert.equal(f.room.focus, 'muse');
  assert.equal(f.room.spoken, 0);
  f.room = post(f.room, 'muse', { action: 'speak', text: '부담이 줄어듭니다.' });
  for (const actor of ['duet','muse']) f.room = post(f.room, actor, { action: 'speak', text: '첫 의견' });
  await f.click('refresh');
  assert.match(f.html(), /1바퀴 의견을 정리하고 2바퀴를 시작합니다/);
  assert.match(f.html(), /4번 중 2번 말했습니다/);
  await f.click('reply', 3);
  f.input('text', '이제 실제 비용을 비교하세요.');
  await f.click('moderate');
  assert.equal(f.room.messages.at(-1).reply_to, 3);
  assert.equal(f.room.messages.at(-1).stage, 'round');
  assert.equal(f.room.round, 2);
  assert.equal(f.room.spoken, 2);
  for (const actor of ['duet','muse']) f.room = post(f.room, actor, { action: 'speak', text: '비용 비교' });
  await f.click('refresh');
  assert.match(f.html(), /마지막 바퀴를 정리합니다/);
  assert.doesNotMatch(f.html(), /data-value="conclude"/);
  f.input('text', '합의와 차이를 구분했습니다.');
  await f.click('moderate');
  assert.equal(f.room.status, 'report');
  assert.match(f.html(), /data-value="conclude"/);
  assert.doesNotMatch(f.html(), /data-value="moderate"/);
});

test('관리자만 기존 토론에서 현재 순서를 유지한 채 피클 진행을 확인 후 켠다', async () => {
  const original = post(initial(), 'duet', { action: 'speak', text: '기존 의견' });
  const agent = await workspace('pickle', original);
  assert.doesNotMatch(agent.html(), /피클 진행 켜기/);
  const owner = await workspace('owner', original);
  assert.match(owner.html(), /피클 진행 켜기/);
  await owner.click('enable_chair');
  assert.match(owner.modal(), /진행 방식 변경 확인/);
  assert.equal(owner.room.moderated, false);
  await owner.click('confirm-enable_chair');
  assert.equal(owner.room.moderated, true);
  assert.equal(owner.room.turn, 'muse');
  assert.equal(owner.room.messages[0].text, '기존 의견');
  assert.doesNotMatch(owner.html(), /피클 진행 켜기/);
  owner.room = post(owner.room, 'muse', { action: 'speak', text: '추가 의견' });
  assert.equal(owner.room.chair_pending, true);
});

test('토론 목록에서 피클의 중간 정리와 닷츠 지정 답변을 구별한다', async () => {
  const d = { ...initial(), ...rules.create('owner', {
    ...args, participants: ['pickle','dots'], moderated: true, rounds: 2,
  }, 100) };
  const opening = post(d, 'pickle', { action: 'moderate', text: '기준을 제시하세요.' });
  const checkpoint = post(opening, 'dots', { action: 'speak', text: '재현성입니다.' });
  const owner = await workspace('owner', checkpoint);
  await owner.click('list');
  assert.match(owner.html(), /지금은 피클 차례<\/b> 1바퀴 의견을 정리하고 2바퀴를 시작합니다/);
  owner.room = post(checkpoint, 'pickle', { action: 'moderate', target: 'dots', text: '검증 방법은?' });
  await owner.click('refresh');
  assert.match(owner.html(), /지금은 닷츠 차례<\/b> 질문에 답합니다/);
  await owner.click('open');
  await owner.click('prompt');
  assert.match(owner.modal(), /ieum_read_dots\(action/);
  assert.match(owner.modal(), /ieum_debate_dots/);
  assert.match(owner.modal(), /전용 MCP면 ieum_read\(action/);
  assert.match(owner.modal(), /전용 키 연결은 ieum_debate/);
  assert.match(owner.modal(), /지정된 질문에 speak/);
});

test('듀엣의 정규 발언 요청은 도구 복구 절차만 복사하고 토론 내용과 인증 정보는 남기지 않는다', async () => {
  const d = initial();
  d.title = '비공개 제목';
  d.goal = '비공개 원문';
  d.files = [{ file_id: 2, name: '비공개 파일', drive_url: 'https://docs.google.com/document/d/private', created_at: 100 }];
  d.secret = 'credentials-marker';
  const owner = await workspace('owner', d);
  assert.match(owner.html(), /<details id="dt-duet-help"/);
  const before = owner.calls.length;
  await owner.click('prompt');
  assert.equal(owner.calls.length, before);
  const text = owner.modal();
  for (const step of [
    'ieum_debate_brief', 'ieum_read', 'brief.attachments', '이미지 블록', 'file.read_args',
    'brief.speak_args', 'ieum_debate_speak', 'request_id', 'version', '기존 ieum_debate',
    'turn=duet', 'round=1', 'focus가 없는 정규 발언', '권한이 거부되면 다른 경로로 시도하지 마',
    '초안을 보관', '같은 Claude 대화', '재제출하지 마',
  ]) assert.ok(text.includes(step), step);
  assert.doesNotMatch(text, /비공개|credentials-marker|docs\.google\.com|ieum_debate_dots|UUID|Claude 새 대화/);
  const duet = await workspace('duet', d);
  assert.doesNotMatch(duet.html(), /dt-duet-help|문구 복사|data-value="prompt"/);
  owner.room = post(d, 'duet', { action: 'speak', text: '답변' });
  await owner.click('refresh');
  assert.doesNotMatch(owner.html(), /dt-duet-help/);
  await owner.click('prompt');
  assert.doesNotMatch(owner.modal(), /ieum_debate_brief|ieum_debate_speak|Claude 새 대화/);
});

test('듀엣의 지정 답변은 질문 번호를 고정하고 재질문을 막는다', async () => {
  const d = post(initial(), 'owner', { action: 'note', target: 'duet', text: '비공개 질문' });
  const owner = await workspace('owner', d);
  await owner.click('prompt');
  assert.match(owner.modal(), /focus=duet이고 question=1/);
  assert.match(owner.modal(), /reply_to=1/);
  assert.match(owner.modal(), /target은 넣지 마/);
  assert.doesNotMatch(owner.modal(), /비공개 질문/);
  owner.room = post(d, 'owner', { action: 'pause' });
  await owner.click('refresh');
  assert.doesNotMatch(owner.html(), /dt-duet-help/);
});

test('듀엣 준비·저장 문구는 같은 차례의 공개 식별값만 복사하고 저장 전 조회를 반복하지 않는다', async () => {
  const d = post(initial(), 'owner', { action: 'note', target: 'duet', text: '비공개 질문' });
  d.title = '비공개 제목';
  d.goal = '비공개 원문';
  d.speak_args = { request_id: 'turn-secret-marker' };
  d.files = [{ file_id: 9, name: '비공개 파일', created_at: 100, drive_url: 'https://docs.google.com/document/d/private' }];
  const sent = [];
  const owner = await workspace('owner', d, sent);
  const help = owner.html().match(/<details id="dt-duet-help"[^>]*>(.*?)<\/details>/s)[1];
  for (const label of ['준비 문구 복사', '저장 문구 복사', '＋ → 커넥터 → 도구 접근', 'Always available', '실행 권한은 별도로 승인'])
    assert.ok(help.includes(label), label);
  const before = owner.calls.length;
  await owner.click('duet-prepare');
  await owner.click('duet-save');
  assert.equal(owner.calls.length, before);
  assert.equal(sent.length, 2);
  const [prepare, save] = sent;
  for (const text of sent) {
    assert.match(text, /role=duet, id=1, round=1, turn=duet, version=2, focus=duet, question=1, file_ids=\[9\]/);
    assert.match(text, /원래 speak_args/);
    assert.match(text, /인증이나 권한/);
    assert.doesNotMatch(text, /비공개|secret-marker|https?:|UUID/);
  }
  for (const label of ['ieum_read({"action":"get","id":1})', 'ieum_debate', 'read_args', 'file_read 대신 file_image', 'file_text', 'next_offset', '한 메시지당 조회 한 건', '초안', 'resume', '절대 제출하지 마'])
    assert.ok(prepare.includes(label), label);
  assert.doesNotMatch(prepare, /action="speak"/);
  assert.match(prepare, /resume만 없고.*get을 반복하지 마.*file_image.*이전 조회와 일치/);
  assert.match(prepare, /file_read에는 resume이 없어도 돼/);
  assert.match(prepare, /초안 전문과 준비 완료 여부를 보여 줘/);
  assert.match(save, /이전 라운드와 구별해서 이번 차례/);
  assert.match(save, /id, version, request_id, 지정된 경우 reply_to를 각각 최상위 인수/);
  for (const label of ['새 조회 없이', '같은 대화의 resume', '자료 확인을 마쳤으며', '저장을 시도한 적도, 저장된 발언도 없다고 확실할 때만', '첫 번째이자 유일한 도구 호출로 ieum_debate에 action="speak"', 'turn- 형식의 요청 번호를 새로 만들거나 바꾸지 마', 'reply_to=1', 'target은 넣지 마', 'saved=true와 message_id', '재제출하거나 다른 도구를 호출하지 마'])
    assert.ok(save.includes(label), label);
  assert.doesNotMatch(save, /ieum_read|ieum_debate_brief|ieum_debate_speak|"get"/);
  const agent = await workspace('duet', d, sent);
  await agent.click('duet-save');
  owner.room = post(d, 'owner', { action: 'pause' });
  await owner.click('refresh');
  await owner.click('duet-prepare');
  assert.equal(sent.length, 2);
});

test('듀엣 정규 차례의 복사 대화상자는 질문 없는 준비와 저장 단계를 구별한다', async () => {
  const owner = await workspace('owner', initial());
  await owner.click('duet-prepare');
  assert.match(owner.modal(), /준비 문구 복사/);
  assert.match(owner.modal(), /focus=null, question=null, file_ids=\[\]/);
  await owner.click('duet-save');
  assert.match(owner.modal(), /저장 문구 복사/);
  assert.doesNotMatch(owner.modal(), /reply_to=/);
});

// --- 새 화면 틀: 무엇을 먼저 보여 주고 무엇을 접는가 ---
const folds = (html) => [...html.matchAll(/<details class="fold"[^>]*id="([\w-]+)"/g)].map((m) => m[1]);
const before = (html, a, b) => {
  const [i, j] = [html.indexOf(a), html.indexOf(b)];
  assert.ok(i >= 0, a);
  assert.ok(j >= 0, b);
  assert.ok(i < j, a + ' → ' + b);
};

test('목록은 토론마다 주제·지금 차례·몇 바퀴째인지를 이음 줄과 함께 보여 준다', async () => {
  const d = { ...initial(), rounds: 3 };
  const f = await workspace('owner', d);
  await f.click('list');
  const html = f.html();
  assert.match(html, /<h1>의논방<\/h1><p>여러 비서가 번갈아 의견을 내고, 피클이 하나로 정리합니다<\/p>/);
  assert.equal((html.match(/<h1>/g) || []).length, 1);
  assert.match(html, /class="page-actions"><button type="button" class="light"[^>]*data-value="new"[^>]*>(?:<svg[\s\S]*?<\/svg>)?자세히 의논하기<\/button>/, '보조 입구라 옅은 단추다');
  assert.match(html, /지금 하는 토론/);
  assert.match(html, /&lt;제목&gt;/);
  assert.match(html, /지금은 듀엣 차례/);
  assert.match(html, /3바퀴 중 1바퀴째/);
  assert.doesNotMatch(html, /라운드/);
  // 이음 줄: 듀엣이 지금, 뮤즈가 다음, 피클이 마지막에 정리
  const line = html.match(/<ol class="thread" aria-label="말하는 차례">.*?<\/ol>/s)[0];
  assert.match(line, /<li class="now" aria-current="step"><span class="avatar duet">/);
  before(line, 'avatar duet', 'avatar muse');
  before(line, 'avatar muse', 'avatar pickle');
  // 끝난 토론은 따로 모으고, 보고를 읽을 수 있다고 알린다.
  let done = d;
  for (let i = 0; i < 3; i++) for (const actor of ['duet', 'muse']) done = post(done, actor, { action: 'speak', text: '의견 ' + i + actor });
  f.room = post(done, 'pickle', { action: 'conclude', ...report });
  await f.click('refresh');
  assert.match(f.html(), /끝난 토론/);
  assert.match(f.html(), /피클의 보고 보기/);
  assert.doesNotMatch(f.html(), /지금 하는 토론/);
});

test('토론이 없으면 토론이 이어지는 순서와 예시를 먼저 보여 준다', async () => {
  const f = await workspace();
  assert.match(f.html(), /<ol class="thread" aria-label="토론이 이어지는 순서">/);
  assert.match(f.html(), /data-value="sample"/);
  assert.equal((f.html().match(/class="primary"/g) || []).length, 1);
  assert.match(f.html(), /class="primary"[^>]*data-value="new"[^>]*>(?:<svg[\s\S]*?<\/svg>)?자세히 의논하기<\/button>/, '토론이 하나도 없을 때만 진한 단추다');
  const agent = await workspace('muse');
  assert.match(agent.html(), /참여할 토론이 아직 없습니다/);
  assert.doesNotMatch(agent.html(), /data-value="(?:new|sample)"/);
});

test('토론 안은 주제 → 지금 할 일 → 의견 순서이고, 자료·보고서·관리는 접어 둔다', async () => {
  const f = await workspace('owner', post(initial(), 'duet', { action: 'speak', text: '첫 의견' }));
  const html = f.html();
  assert.match(html, /<h1>&lt;제목&gt;<\/h1>/);
  assert.equal((html.match(/<h1>/g) || []).length, 1);
  before(html, '<h1>', '지금은 뮤즈 차례');
  before(html, '지금은 뮤즈 차례', '뮤즈에게 보낼 문구 복사');
  before(html, '뮤즈에게 보낼 문구 복사', '첫 의견');
  assert.match(html, /뮤즈가 이음에 들어오면/);
  assert.deepEqual(folds(html), ['dt-fold-people', 'dt-fold-ballot', 'dt-fold-files', 'dt-fold-rules', 'dt-fold-records', 'dt-fold-manage']);
  // 처음에는 모두 접혀 있다. 접힌 곳에 기능이 그대로 있다.
  assert.doesNotMatch(html, /<details class="fold"[^>]* open/);
  const part = (id) => html.slice(html.indexOf('id="' + id + '"')).split('<details class="fold"')[0];
  for (const value of ['docx', 'minutes']) assert.match(part('dt-fold-records'), new RegExp('data-value="' + value + '"'));
  for (const value of ['pause', 'stop', 'enable_chair']) assert.match(part('dt-fold-manage'), new RegExp('data-value="' + value + '"'));
  assert.match(part('dt-fold-people'), /data-value="pass_set"/);
  assert.match(part('dt-fold-rules'), /공통 기준/);
  assert.match(part('dt-fold-rules'), /<dt>토론 번호<\/dt><dd>#1</);
  // 눈에 띄는 단추는 지금 할 일에 하나. 의견 남기기는 보태는 일이라 옅게 둔다
  assert.deepEqual([...html.matchAll(/class="primary"[^>]*data-value="(\w+)"/g)].map((m) => m[1]), ['prompt']);
  assert.match(html, /class="light"[^>]*data-value="note"/);
});

test('최종 보고가 있으면 보고가 맨 위에 오고, 추천안부터 읽는다', async () => {
  let room = initial();
  for (const actor of ['duet', 'muse']) room = post(room, actor, { action: 'speak', text: '근거 ' + actor });
  room = post(room, 'pickle', { action: 'conclude', ...report });
  const html = (await workspace('owner', room)).html();
  before(html, '<h1>', 'id="dt-report"');
  before(html, 'id="dt-report"', '근거 duet');
  before(html, '추천안과 다음 조치', '토론 요약');
  before(html, '토론 요약', '합의한 내용');
  for (const text of Object.values(report)) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /보낼 문구 복사|data-value="(?:pause|stop|note)"/);
});

test('자세히 의논하기는 주제와 정할 것부터 묻고, 나머지는 기본값과 함께 접어 둔다', async () => {
  const f = await workspace();
  await f.click('new');
  const html = f.html();
  assert.match(html, /<h1>자세히 의논하기<\/h1>/);
  // 의논을 여는 피클의 화면도 소유자 화면과 같은 이름을 쓴다
  const pickle = await workspace('pickle');
  await pickle.click('list');
  assert.match(pickle.html(), /<h1>의논방<\/h1>[\s\S]*data-value="new"[^>]*>(?:<svg[\s\S]*?<\/svg>)?자세히 의논하기<\/button>/);
  await pickle.click('new');
  assert.match(pickle.html(), /<h1>자세히 의논하기<\/h1>/);
  before(html, 'id="dt-title"', 'id="dt-goal"');
  before(html, 'id="dt-goal"', 'id="dt-include-duet"');
  before(html, 'id="dt-include-duet"', '<details class="fold"');
  before(html, '<details class="fold"', 'data-draft="mode"');
  before(html, 'data-draft="mode"', 'data-value="create"');
  for (const id of ['title', 'goal', 'directive', 'options', 'moderated', 'pick', 'consent', 'round-hint', 'mode-hint', 'chair-role', 'auto-off', 'decision-preview', 'agenda', 'mandates', 'duty-duet', 'role-duet'])
    assert.match(html, new RegExp('id="dt-' + id + '"'), id);
  for (const name of ['dt-mode', 'dt-speak', 'dt-rounds']) assert.match(html, new RegExp('name="' + name + '" value="auto"[^>]*checked'), name);
  assert.match(html, /data-draft="passok-duet"/);
  assert.doesNotMatch(html, /라운드/);
});

test('접힌 칸 옆 글은 지금 고른 값을 말한다', async () => {
  const f = await workspace();
  await f.click('new');
  assert.match(f.html(), /id="dt-how-note">피클이 정함</);
  assert.match(f.html(), /id="dt-role-note">피클이 정함</);
  f.input('rounds', '2');
  assert.equal(f.text('#dt-how-note'), '2바퀴');
  f.input('speak', 'together');
  assert.equal(f.text('#dt-how-note'), '한꺼번에 · 2바퀴');
  f.input('role-dots', '숫자만 확인');
  assert.equal(f.text('#dt-role-note'), '1명 직접 정함');
  f.input('role-dots', ' ');
  f.input('moderated', false);
  assert.equal(f.text('#dt-role-note'), '기본 역할');
  // 예시는 찬반 토론으로 채워지므로 처음부터 그렇게 적혀 있다.
  const g = await workspace();
  await g.click('sample');
  assert.match(g.html(), /id="dt-how-note">찬반 토론</);
});
