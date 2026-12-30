import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { readFileSync } from 'node:fs';

// 보던 자리를 지키는 focusSpot·focusBack은 ui/easy.js에 있다
const source = readFileSync('ui/easy.js', 'utf8') + '\n;\n' + readFileSync('ui/live.js', 'utf8');
const roles = { pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠', owner: '관리자' };
const now = 5_000;
const value = (x) => JSON.parse(JSON.stringify(x));
async function workspace(role = 'owner', mode = 'normal') {
  const timers = new Map(),
    calls = [],
    handlers = {},
    nodes = new Map(),
    sent = [];
  let timerId = 0;
  function node(id) {
    if (!nodes.has(id))
      nodes.set(id, {
        id,
        checked: false,
        hidden: false,
        open: false,
        innerHTML: '',
        outerHTML: '',
        textContent: '',
        value: '',
        disabled: false,
        addEventListener(name, fn) {
          handlers[id + name] = fn;
        },
        close() {
          this.open = false;
          handlers[id + 'close']?.();
        },
        focus() {},
        removeAttribute() {},
        setAttribute() {},
        querySelector() {
          return null;
        },
        contains() {
          return false;
        },
      });
    return nodes.get(id);
  }
  const event = {
    event_id: 'opaque',
    role: 'duet',
    id: 1,
    scope: 'debate',
    at: now - 950,
    kind: 'vote',
    urgent: false,
  };
  const snapshot = {
    now,
    role,
    mode,
    events: [
      event,
      { ...event, role: 'dots', id: 2, seen: now - 1, urgent: true, kind: 'mention' },
      { ...event, role: 'dots', id: 3, done: now - 10 },
      { ...event, role: '<img src=untrusted>', id: 4 },
    ],
    agents: Object.keys(roles).map((role) => ({
      role,
      checked: 3,
      pending: 1,
      done: 3,
      average_seconds: 80,
    })),
    dots: {
      ready: true,
      active: 2,
      bridge_active: 1,
      account: { active: 1, accepted: 2, pending: 0, failed: 0, last_verified: 4800, next_expiry: 5500 },
    },
  };
  const thread = {
    role,
    scope: 'debate',
    id: 1,
    writable: true,
    targets: Object.keys(roles).filter((x) => x !== role),
    comments: [
      {
        author: 'duet',
        comment_id: 12,
        at: 100,
        text: '작업 <script>',
        target: 'owner',
        can_resolve: true,
        reply_targets: ['duet', 'owner'],
      },
    ],
  };
  const fixture = { role, mode, node, timers, calls, thread, sent, snapshot };
  const context = {
    PROMPTS: JSON.parse(readFileSync('ui/prompts.json','utf8')),
    role,
    mode: 'live',
    DEMO: false,
    crypto,
    labels: Object.keys(roles).slice(0, 4),
    names: roles,
    state: { compose_workspace: 'room-A' },
    modal: node('modal'),
    document: {
      addEventListener(name, fn) {
        handlers[name] = fn;
      },
      hidden: false,
    },
    window: {},
    navigator: {
      clipboard: {
        writeText(txt) {
          sent.push(txt);
        },
      },
    },
    setTimeout(fn, ms) {
      timers.set(++timerId, { fn, ms });
      return timerId;
    },
    clearTimeout(n) {
      timers.delete(n);
    },
    isOwner: () => context.role === 'owner',
    h: (s) => String(s).replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
    time: (v) => '시각 ' + v,
    icon: () => '',
    avatar: (k) => '[' + k + ']',
    toast: (txt) => (fixture.toast = txt),
    error: (txt) => (fixture.error = txt),
    action: () => '<button/>',
    dialog: (title, html) => {
      node('modal').open = true;
      node('modal').innerHTML = html;
    },
    $: (sel) => node(sel.slice(1)),
    automationOpen: (item) => (fixture.link = value(item)),
    api: async (path, data) => {
      calls.push({ path, ...value(data) });
      if (fixture.fail) {
        fixture.fail = false;
        throw Error('오류');
      }
      if (path === 'live') {
        if (data.action === 'overview') return structuredClone(snapshot);
        if (data.action === 'subscription_status') return { role, dots: structuredClone(snapshot.dots) };
        if (data.action === 'mode') snapshot.mode = data.mode;
        return { ok: true };
      }
      assert.equal(path, 'thread');
      return { ...structuredClone(thread), saved: data.action !== 'list' };
    },
  };
  const hub = runInNewContext(source + '\nliveHub', context);
  Object.assign(fixture, {
    ctx: context,
    hub,
    html: () => node('live').outerHTML,
    input(id, val) {
      const target = node(id);
      target.value = val;
      handlers.change({ target, type: 'change' });
    },
    click(lh, extra = {}) {
      const btn = {
        isConnected: true,
        dataset: { lh, ...extra },
        closest: (sel) => sel === '#lh-thread' && node('modal').open,
      };
      return handlers.click({ target: { closest: () => btn } });
    },
    async poll() {
      const pending = [...timers.entries()].at(-1);
      assert.ok(pending);
      timers.delete(pending[0]);
      await pending[1].fn();
    },
  });
  hub.page();
  await hub.enter();
  return fixture;
}

test('활동(예전 실시간 협업)은 대기 상태와 처리 시간을 구별하고 정기 점검 기록을 만들지 않는다', async () => {
  const w = await workspace();
  assert.match(w.html(), /<h1>활동<\/h1>/);
  assert.doesNotMatch(w.html(), /실시간 협업/, '옛 이름은 화면에 없다');
  assert.deepEqual(w.calls, [{ path: 'live', action: 'overview' }]);
  assert.match(w.html(), /투표 요청/);
  assert.match(w.html(), /1분 20초/);
  assert.match(w.html(), /지연/);
  assert.match(w.html(), /댓글 요청/);
  assert.match(w.html(), /활성 구독 1건/);
  assert.doesNotMatch(w.html(), /설정 문구 복사/);
  assert.doesNotMatch(w.html(), /untrusted|토론 #3/);
  await w.click('filter', { tab: 'done' });
  assert.match(w.html(), /토론 #3/);
  assert.doesNotMatch(w.html(), /토론 #1/);
  await w.click('filter', { tab: 'all' });
  await w.click('view', { index: '0' });
  assert.deepEqual(w.link, { type: 'debate', id: 1 });
  await w.click('copy', { index: '0' });
  assert.match(w.sent[0], /듀엣.*토론 #1.*투표/);
  await w.click('subscribe');
  assert.equal(w.sent.length, 1);
  assert.equal(w.calls.length, 1);
  await w.click('unsubscribe');
  assert.equal(w.calls.length, 1);
  assert.match(w.node('modal').innerHTML, /앱 구독과 연결 키 구독을 모두 해제합니다/);
  assert.match(w.node('modal').innerHTML, /class="sec-danger"[^>]*data-lh="confirm-stop"|data-lh="confirm-stop"[^>]*class="sec-danger"/, '끊는 단추는 빨강');
  await w.click('confirm-stop');
  assert.deepEqual(w.calls.at(-2), { path: 'live', action: 'unsubscribe', confirm: true });
  await w.click('priority', { index: '0' });
  assert.deepEqual(w.calls.at(-2), { path: 'live', action: 'priority', event_id: 'opaque', urgent: true });
  await w.click('recover');
  assert.equal(w.calls.at(-2).action, 'recover');
});
test('닷츠 구독은 계정별 등록, 전달 접수, 첫 실행을 구분하고 새로고침에 구독을 만들지 않는다', async () => {
  const w = await workspace();
  assert.match(w.html(), /수신 주소 확인 · 시각 4800/);
  assert.match(w.html(), /가장 빠른 만료 · 시각 5500/);
  assert.match(w.html(), /이음 이벤트 전달<\/dt><dd>접수 2건/);
  assert.match(w.html(), /닷츠 첫 실행<\/dt><dd>앱에서 확인/);
  w.snapshot.dots.active = 1;
  w.snapshot.dots.account = { active: 0, inactive: 1, accepted: 0, pending: 0, failed: 1, last_failure: 4900 };
  await w.click('subscription-status');
  assert.match(w.html(), /설정 대기/);
  assert.match(w.html(), /연결 키로 켠 구독 1건/);
  assert.match(w.html(), /종료된 구독 1건/);
  assert.match(w.html(), /최근 실패 · 시각 4900/);
  assert.match(w.html(), /설정 문구 복사/);
  await w.click('subscribe');
  assert.equal(w.sent[0], JSON.parse(readFileSync('ui/prompts.json','utf8')).dots.events);
  w.fail = true;
  await w.click('subscription-status');
  assert.match(w.html(), /상태 확인 불가/);
  assert.doesNotMatch(w.html(), /설정 대기|설정 문구 복사|이음 구독 해제/);
  w.snapshot.dots.ready = false;
  await w.click('subscription-status');
  assert.match(w.html(), /전달 서버 준비 필요/);
  assert.doesNotMatch(w.html(), /설정 문구 복사/);
  assert.deepEqual(w.calls.map(c => c.action), ['overview', 'subscription_status', 'subscription_status', 'subscription_status']);
});
test('닷츠 구독 실패 사유와 이후 해제 요청을 함께 표시하고 대체 지침으로 연결한다', async () => {
  const w = await workspace();
  w.snapshot.dots.active = w.snapshot.dots.account.active = 0;
  w.snapshot.dots.attempts = [
    { channel: 'account', operation: 'unsubscribe', at_ms: Date.UTC(2026, 11, 16, 7, 51, 15), code: null, reason: 'removed' },
    { channel: 'account', operation: 'subscribe', at_ms: Date.UTC(2026, 11, 16, 7, 51, 14), code: -32015, reason: 'callback_origin' },
    { channel: 'bridge', operation: 'subscribe', at_ms: Date.UTC(2026, 11, 16, 7, 51, 14), code: -32602, reason: 'invalid_signing_key' },
  ];
  await w.click('subscription-status');
  assert.match(w.html(), /최근 등록 실패/);
  assert.match(w.html(), /16:51:14.*콜백 주소의 서비스가 이음 허용 목록에 없음.*-32015/);
  assert.match(w.html(), /16:51:15.*해제 요청 처리 완료/);
  assert.match(w.html(), /기존 예약은 그대로 유지하세요/);
  assert.doesNotMatch(w.html(), /웹훅 서명 설정을 확인할 수 없음/);
  assert.match(w.html(), /검증 정책 변경 전 기록/);
  const attempt = w.snapshot.dots.attempts[1];
  Object.assign(attempt, { policy: 2, origin: 'https://foreign.example' });
  await w.click('subscription-status');
  assert.equal(w.calls.at(-1).diagnostic, true);
  assert.match(w.html(), /차단된 출처 · https:\/\/foreign.example/);
  assert.doesNotMatch(w.html(), /검증 정책 변경 전 기록|href="https:\/\/foreign.example"/);
  attempt.reason = 'callback_redirect';
  await w.click('subscription-status');
  assert.match(w.html(), /다른 주소로 이동을 요청해 중단/);
  assert.doesNotMatch(w.html(), /foreign.example/);
});
test('역할 화면에는 본인 차례만 보이며 구독 설정과 전체 제어를 허용하지 않는다', async () => {
  const w = await workspace('duet');
  assert.match(w.html(), /토론 #1/);
  assert.doesNotMatch(w.html(), /토론 #2|닷츠 이벤트 구독|긴급 지정|운영 모드|누락 점검/);
  for (const lh of ['apply', 'priority', 'unsubscribe', 'subscribe', 'recover', 'subscription-status'])
    await w.click(lh, { index: '0' });
  assert.equal(w.calls.length, 1);
  assert.deepEqual(w.sent, []);
});
test('활동 기록 맨 위 · 지금 기다리는 일을 사람 말로 보여 주고 운영 모드는 운영 설정 대화상자에서 바꾼다', async () => {
  const w = await workspace();
  w.ctx.mode = 'operations';
  w.ctx.state.jobs = [];
  w.ctx.automationCenter = { titleOf: (scope, id) => (scope === 'debate' && id === 1 ? '강연 <온라인>' : '') };
  await w.hub.refresh();
  const html = w.html();
  // 화면 제목(활동 기록)은 위에 이미 있으므로 되풀이하지 않는다. '지금 점검'도 제목 줄에 있다.
  assert.match(html, /<h2[^>]*>지금 진행 중<\/h2>/);
  assert.doesNotMatch(html, />활동 기록<|지금 점검/);
  // 누가 · 무엇을 할 차례인지 한 문장으로. 제목을 알면 제목을, 모르면 번호를 적는다.
  assert.match(html, /듀엣이 투표할 차례예요[\s\S]*?강연 &lt;온라인&gt;/);
  assert.match(html, /닷츠가 댓글에 답할 차례예요[\s\S]*?토론 #2/);
  assert.match(html, /15분째 · 아직 안 봤어요/);
  assert.match(html, /is-bad">긴급/);
  assert.match(html, /is-wait">오래 기다림/);
  assert.doesNotMatch(html, /토론 #3|untrusted|발언 차례|투표 요청|통합 조회/);
  // 열기 하나만 보이고 댓글·긴급·문구 복사는 '더 보기' 안에 있다.
  const row = html.slice(html.indexOf('<li'), html.indexOf('</li>'));
  assert.match(row, /data-lh="view" class="light"[\s\S]*?<details[\s\S]*?data-lh="thread"[\s\S]*?data-lh="priority"[\s\S]*?data-lh="copy"/);
  assert.match(html, /data-action="opssettings" data-part="mode"[^>]*>일반 모드 · 20초/);
  assert.match(html, /data-action="opsrefresh"/);
  assert.doesNotMatch(html, /누락·전달 점검|누락 점검|data-lh="recover"|id="lh-mode"/);
  // 지난 요청은 접어 둔다. 갈래·담당 고르기·처리 시간 기준 설명은 그 안에 그대로 있다.
  const log = w.hub.log();
  assert.match(log, /id="live-log"[\s\S]*?<details class="fold[^"]*" data-panel="act-log" ?>[\s\S]*?요청 기록/);
  assert.match(log, /id="lh-agent"[\s\S]*?data-tab="done"[\s\S]*?15분이 지나면/);
  await w.click('filter', { tab: 'done' });
  assert.match(w.node('live-log').outerHTML, /끝냄[\s\S]*?토론 #3/);
  assert.doesNotMatch(w.node('live-log').outerHTML, /토론 #2/);
  // 운영 설정 대화상자 안의 운영 모드: 적용하면 상자만 다시 그린다.
  const box = w.hub.modeControls();
  assert.match(box, /id="lh-mode-box"[\s\S]*id="lh-mode"[\s\S]*data-lh="apply"/);
  w.input('lh-mode', 'urgent');
  w.input('lh-span', '15');
  await w.click('apply');
  assert.deepEqual(w.calls.find((c) => c.action === 'mode'), { path: 'live', action: 'mode', mode: 'urgent', minutes: 15 });
  assert.match(w.node('lh-mode-box').innerHTML, /value="urgent" selected/);
  assert.equal(w.hub.modeName(), '긴급 업무');
});
test('기다리는 일이 없으면 그렇게 한 줄로 말하고, 많으면 먼저 온 5건만 펼친다', async () => {
  const w = await workspace();
  w.ctx.mode = 'operations';
  const [first] = w.snapshot.events;
  w.snapshot.events = Array.from({ length: 8 }, (_, i) => ({ ...first, scope: 'job', kind: 'job', id: i + 1 }));
  await w.hub.refresh();
  const html = w.html();
  assert.match(html, /지금 진행 중<\/h2>[\s\S]*?8건/);
  const more = html.indexOf('data-panel="act-now-more"');
  assert.equal((html.slice(0, more).match(/<li/g) || []).length, 5);
  assert.match(html.slice(more), /나머지 3건/);
  w.snapshot.events = [];
  await w.hub.refresh();
  assert.match(w.html(), /지금 기다리는 일이 없어요/);
  assert.doesNotMatch(w.html(), /<li/);
});
test('운영 설정 대화상자 · 운영 모드는 h3, 적용 뒤 포커스는 적용 버튼에 남고 사용 안내 링크가 있다', async () => {
  const w = await workspace();
  w.ctx.mode = 'operations';
  await w.hub.refresh();
  assert.match(w.hub.log(), /href="\/guide\/detail#automation">사용 안내/);
  const box = w.hub.modeControls();
  assert.match(box, /<h3>운영 모드<\/h3>/);
  assert.match(box, /id="lh-mode-apply"/);
  // 키보드로 적용: 포커스가 대화상자 안 적용 버튼에 있음
  const apply = { id: 'lh-mode-apply' };
  w.node('lh-mode-box').contains = (x) => x === apply;
  w.ctx.document.activeElement = apply;
  let focused = 0;
  w.node('lh-mode-apply').focus = () => focused++;
  w.input('lh-mode', 'urgent');
  w.input('lh-span', '15');
  await w.click('apply');
  assert.match(w.node('lh-mode-box').innerHTML, /<h3>운영 모드<\/h3>/);
  assert.ok(focused > 0);
});
test('활동 기록 · 저절로 새로 그려도 보던 일의 같은 단추에 그대로 있고, 그 일이 끝났으면 새로고침 단추로 간다', async () => {
  const w = await workspace();
  w.ctx.mode = 'operations';
  const [first] = w.snapshot.events;
  w.snapshot.events = [1, 2].map((id) => ({ ...first, scope: 'job', kind: 'job', id, event_id: 'e' + id }));
  await w.hub.refresh();
  assert.match(w.html(), /<li data-event="e1">[\s\S]*data-lh="view"[\s\S]*<li data-event="e2">/);
  // 화면 흉내: 줄마다 열기·댓글 단추, 그 위에 새로고침
  const make = (dataset, event) => ({ id: '', tagName: 'BUTTON', dataset, hits: 0, parentElement: { dataset: {} }, getAttribute: () => null,
    closest: () => (event ? { dataset: { event } } : null), focus() { this.hits++; } });
  const paint = (events) => {
    const all = [make({ action: 'opsrefresh' }), ...events.flatMap((event, i) => ['view', 'thread'].map((lh) => make({ lh, index: String(i) }, event)))];
    Object.assign(w.node('live'), { contains: (x) => all.includes(x), querySelectorAll: () => all, querySelector: (q) => (q.includes('[data-action="opsrefresh"]') ? all[0] : null) });
    return all;
  };
  let before = paint(['e1', 'e2']), after;
  Object.defineProperty(w.node('live'), 'outerHTML', { configurable: true, set() { after = paint(this.next); }, get: () => '' });
  w.ctx.document.activeElement = before[3]; // e2 · 열기
  w.node('live').next = ['e0', 'e1', 'e2'];
  await w.hub.refresh(true);
  assert.deepEqual(after.map((x) => x.hits), [0, 0, 0, 0, 0, 1, 0]);
  w.ctx.document.activeElement = after[5];
  w.node('live').next = ['e0', 'e1'];
  await w.hub.refresh(true);
  assert.deepEqual(after.map((x) => x.hits), [1, 0, 0, 0, 0]);
  // 이 화면 밖에 있던 초점은 건드리지 않는다
  w.ctx.document.activeElement = {};
  await w.hub.refresh(true);
  assert.deepEqual(after.map((x) => x.hits), [0, 0, 0, 0, 0]);
});
test('비서 화면의 협업 운영 제목은 활동 기록이 아니라 활동', async () => {
  const w = await workspace('pickle');
  w.ctx.mode = 'operations';
  await w.hub.refresh();
  assert.match(w.html(), /<h2>활동<\/h2>/);
  assert.doesNotMatch(w.html(), /활동 기록|guide#automation/);
});
test('집중 모드는 화면이 보일 때만 5초 간격으로 확인하고 입력 중인 설정을 유지한다', async () => {
  const w = await workspace();
  assert.equal([...w.timers.values()][0].ms, 20000);
  w.input('lh-mode', 'focus');
  w.input('lh-span', '15');
  await w.poll();
  assert.equal(w.calls.length, 2);
  assert.match(w.html(), /value="focus" selected/);
  assert.match(w.html(), /value="15" selected/);
  await w.click('apply');
  assert.deepEqual(w.calls.at(-2), { path: 'live', action: 'mode', mode: 'focus', minutes: 15 });
  assert.equal([...w.timers.values()][0].ms, 5000);
  w.ctx.document.hidden = true;
  const count = w.calls.length;
  await w.poll();
  assert.equal(w.calls.length, count);
  w.ctx.document.hidden = false;
  await w.poll();
  assert.equal(w.calls.at(-1).action, 'overview');
  w.ctx.mode = 'jobs';
  await w.poll();
  assert.equal(w.timers.size, 0);
});
test('댓글은 대상과 답글 권한을 확인하고 자동 갱신 중 초안을 유지한다', async () => {
  const w = await workspace();
  await w.hub.open('debate', 1);
  assert.match(w.node('modal').innerHTML, /담당 지정/);
  assert.match(w.node('lh-list').innerHTML, /작업 &lt;script&gt;/);
  await w.click('reply', { comment: '12' });
  assert.equal(w.node('lh-target').value, 'duet');
  w.input('lh-text', '@듀엣 검토해 주세요');
  w.thread.comments[0].text = '수정';
  await w.poll();
  assert.equal(w.node('lh-text').value, '@듀엣 검토해 주세요');
  assert.match(w.node('lh-list').innerHTML, /수정/);
  w.fail = true;
  await w.click('post');
  assert.match(w.error, /새로고침/);
  const payload = w.calls.at(-1);
  assert.deepEqual(payload, {
    path: 'thread',
    scope: 'debate',
    id: 1,
    action: 'post',
    target: 'duet',
    reply_to: 12,
    text: '@듀엣 검토해 주세요',
    request_id: payload.request_id,
  });
  assert.ok(payload.request_id);
  await w.click('thread-reload');
  await w.click('post');
  assert.deepEqual(w.calls.at(-1), payload);
  assert.equal(w.node('lh-text').value, '');
  await w.click('resolve', { comment: '12' });
  assert.equal(w.calls.at(-1).comment_id, 12);
  assert.equal(w.calls.at(-1).action, 'resolve');
});
test('뮤즈 댓글은 문안 승인 없이 한 번 게시하며 읽기 전용 상태에서는 차단한다', async () => {
  const w = await workspace('muse');
  await w.hub.open('debate', 1);
  assert.doesNotMatch(w.node('modal').innerHTML, /직접 검토/);
  w.input('lh-text', '@듀엣 첫 문안');
  w.input('lh-text', '@듀엣 변경된 문안');
  await w.click('post');
  assert.equal(w.calls.at(-1).reviewed, undefined);
  assert.equal(w.calls.at(-1).target, 'duet');
  w.thread.writable = false;
  await w.click('thread-reload');
  assert.equal(w.node('lh-editor').hidden, true);
  await w.click('post');
  assert.equal(w.calls.at(-1).action, 'list');
});

test('소유자는 최신 지침과 이전 전달, 미전달을 구별하고 실제 앱 저장 여부는 추정하지 않는다', async () => {
  const w = await workspace();
  const item = { version: '1.7.0', revision: 'latest', sent_at: null, sent_revision: null, via: null };
  w.snapshot.agents[0].instructions = item;
  w.snapshot.agents[1].instructions = { ...item, sent_at: 4_987, sent_revision: 'latest', via: 'oauth' };
  w.snapshot.agents[2].instructions = { ...item, sent_at: 4_700, sent_revision: 'old<version>', via: 'mcp' };
  await w.hub.refresh();
  const html = w.html();
  assert.match(html, /최신 지침 전달/);
  assert.match(html, /전달 기록 없음/);
  assert.match(html, /다음 접속 때 갱신/);
  assert.match(html, /이전 전달 old&lt;version&gt;/);
  assert.match(html, /시각 4987 · OAuth 전달/);
  assert.match(html, /현재 개정 latest/);
  assert.match(html, /앱의 저장 여부와 실제 적용/);
  const a = await workspace('duet');
  a.snapshot.agents = w.snapshot.agents;
  await a.hub.refresh();
  assert.doesNotMatch(a.html(), /현재 개정|전달 기록 없음|OAuth 전달/);
});

test('소유자와 담당 앱의 #live 주소가 각각 인증된 API로 연결된다', async () => {
  const scripts = [
    'const GUIDE=' + readFileSync('shared/guide.json', 'utf8') + ',PROMPTS={};',
    source,
    'const automationCenter = { reset() {}, page: () => "", enter() {} }; const autonomy = { panel: () => "" };',
    readFileSync('ui/app.js', 'utf8'),
  ].join('\n;\n');
  for (const role of ['owner', 'duet']) {
    const { snapshot, node } = await workspace(role);
    const owner = role === 'owner';
    const state = { role, jobs: [], agents: [], compose_workspace: owner ? 'space' : undefined };
    const log = [];
    node('live').outerHTML = '';
    const ctx = {
      crypto, URLSearchParams, Response,
      location: new URL((owner ? '/room' : '/agent') + '#live', 'https://example.test'),
      document: {
        querySelector: (s) => node(s.slice(1)),
        querySelectorAll: () => [],
        addEventListener() {},
      },
      window: { addEventListener() {} },
      setInterval() {},
      clearTimeout() {},
      setTimeout() {},
      fetch: async (path, options) => {
        if (path === '/api/state') return Response.json(state);
        if (path === '/role-api/check') return Response.json({ status: 'approved' });
        if (path === '/role-api/rpc')
          return Response.json({ result: { content: [{ text: JSON.stringify(state) }] } });
        log.push([path, JSON.parse(options.body), options.headers['X-Ieum-Workspace']]);
        return Response.json(snapshot);
      },
    };
    await runInNewContext(scripts, ctx);
    assert.match(node('root').innerHTML, /class="nav active" data-action="operations"/);
    assert.match(node('root').innerHTML, /id="live-count"/);
    // 관리자는 쉬운 말로, 담당 앱은 요청 이름 그대로 본다.
    assert.match(node('live').outerHTML, owner ? /듀엣이 투표할 차례예요/ : /투표 요청/);
    assert.deepEqual(log, [[owner ? '/api/live' : '/role-api/live', { action: 'overview' }, state.compose_workspace]]);
  }
});
