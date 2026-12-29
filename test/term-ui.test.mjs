// 기한 화면: 기다리는 시간 고르기, 기한 줄과 표시, 답 없는 물음의 안내, 설정 스위치.
// 화면 원본(ui/*.js)을 묶지 않고 바로 읽어 글자로 확인한다. 예) '뮤즈 15:00까지 · 안 오면 16:30쯤 다른 비서에게 넘김'
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext, createContext, runInContext } from 'node:vm';

const read = (name) => readFileSync(name, 'utf8').replaceAll('\r\n', '\n');
const app = read('ui/app.js');
// ui/app.js 맨 바깥의 함수나 값 하나를 그대로 꺼낸다. 예) cut('jobChips')
const cut = (name) => {
  const m = new RegExp('(?:^|\\n)((?:async )?function ' + name + '\\([\\s\\S]*?\\n}\\n|const ' + name + ' =[\\s\\S]*?;\\n)').exec(app);
  assert.ok(m, 'ui/app.js에 ' + name + '이 없습니다');
  return m[1];
};
const names = { pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록', owner: '관리자' };
const labels = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
const plain = (x) => JSON.parse(JSON.stringify(x));
// 2026-12-29 14:00(한국 시각)
const T = Date.UTC(2026, 11, 29, 5, 0) / 1000;
const hour = 3600;
const term = (more = {}) => ({ id: 7, role: 'muse', since: T - hour, due: T + hour, hand: T + 2.5 * hour, ask: false, ...more });
const job = (id, results = { muse: null }, more = {}) => ({ id, title: '업무 ' + id, results, ...more });

// ── ui/care.js ──
function care(state, { role = 'owner', terms = [], demo = false, at = T, fail = null } = {}) {
  const calls = [], toasts = [];
  const box = { terms, fail };
  const ctx = {
    canPost: () => ['owner', 'pickle'].includes(role),
    DEMO: demo, state, names, now: () => box.at ?? at,
    isOwner: () => role === 'owner', careShut: () => false, h: (s) => String(s).replaceAll('<', '&lt;'),
    api: async (path, body, quiet) => {
      calls.push([path, plain(body), quiet]);
      if (box.fail) throw box.fail;
      return path === 'manage' && body.action === 'terms' ? { ok: true, terms: plain(box.terms) } : { ok: true };
    },
    load: async () => {}, toast: (s) => toasts.push(s), error: (s) => toasts.push(s), render() {}, document: { getElementById: () => null },
  };
  runInNewContext(cut('time') + read('ui/care.js') + '\nthis.ui={careBand,manageBand,dueSync,dueLines,dueSigns,dueTag,dueChip};', ctx);
  return { ctx, calls, toasts, box, ...ctx.ui };
}
const ask = (more = {}) => ({ id: 7, record: 70, title: '안내문', kind: 'ask', role: 'dots', target: 'duet', why: 'mine', at: T, ...more });

test('묻는 줄 · 답이 없으면 언제 이음이 넘기는지 덧붙이고, 그 시각을 모르면 예전 글 그대로다', () => {
  const old = care({ care: [], managed: [ask()] }).careBand();
  assert.match(old, /닷츠의 결과가 오지 않음\(내가 고른 담당\)\. 듀엣에게 넘길까요\?<\/span>/);
  assert.doesNotMatch(old, /답이 없/);
  const html = care({ care: [], managed: [ask({ auto_at: T + 4.5 * hour })] }).careBand();
  assert.match(html, /듀엣에게 넘길까요\? 답이 없으면 18:30에 이음이 넘깁니다\.<\/span>/);
  assert.match(html, /data-care="hand" data-id="7"[^>]*>듀엣에게 넘기기<\/button><button[^>]*data-care="wait" data-id="7"[^>]*>계속 기다리기/, '단추는 그대로다');
  // 한 업무에 물음이 둘이면 먼저 오는 시각을 적는다
  const two = care({ care: [], managed: [ask({ auto_at: T + 5 * hour }), ask({ record: 71, role: 'muse', auto_at: T + 3 * hour })] }).careBand();
  assert.match(two, /닷츠·뮤즈의 결과가 오지 않음\(내가 고른 담당\)\. 듀엣에게 넘길까요\? 답이 없으면 17:00에 이음이 넘깁니다\./);
  assert.equal([...two.matchAll(/답이 없으면/g)].length, 1);
  // 내일이면 날짜도 적는다
  assert.match(care({ care: [], managed: [ask({ auto_at: T + 19 * hour })] }).careBand(), /답이 없으면 12\. 30\. 09:00에 이음이 넘깁니다\./);
  // 넘길 비서가 없으면 저절로 넘기지도 못한다
  const none = care({ care: [], managed: [ask({ target: null, auto_at: T + hour })] }).careBand();
  assert.match(none, /대신 맡을 비서가 없음/);
  assert.doesNotMatch(none, /이음이 넘깁니다/);
  // 시각이 이미 지났으면 곧 넘긴다고 적는다
  assert.match(care({ care: [], managed: [ask({ auto_at: T - 60 })] }).careBand(), /듀엣에게 넘길까요\? 답이 없어 곧 이음이 넘깁니다\./);
  assert.doesNotMatch(html + two + none, /undefined|null|NaN|Infinity/);
});

test('챙긴 일 · 늦고 물음에도 답이 없어 넘긴 일은 그 까닭을 적는다', () => {
  const hand = (more) => ({ id: 41, record: 9, title: '안내문', kind: 'hand', role: 'muse', target: 'duet', why: 'quiet', at: T, ...more });
  const html = care({ care: [], managed: [hand(), hand({ id: 40, role: 'duet', target: 'dots' })] }).manageBand();
  assert.match(html, /뮤즈가 늦고 물음에 답이 없어 듀엣에게 넘겼습니다 · /);
  assert.match(html, /듀엣이 늦고 물음에 답이 없어 닷츠에게 넘겼습니다/);
  assert.match(care({ care: [], managed: [hand({ why: 'late' })] }).manageBand(), /뮤즈가 늦어 듀엣에게 넘겼습니다/, '다른 까닭은 그대로다');
});

test('기한 받기 · 관리자 화면에서만, 열린 업무나 챙긴 일이 바뀌었을 때만 받는다', async () => {
  const state = { jobs: [job(7)], managed: [], care: [] };
  const s = care(state, { terms: [term()] });
  assert.equal(await s.dueSync(), true, '기한이 새로 오면 다시 그리라고 알린다');
  assert.deepEqual(s.calls, [['manage', { action: 'terms' }, true]], '뒤에서 읽는 일이라 본인 확인 창을 띄우지 않는다');
  assert.equal(await s.dueSync(), false);
  assert.equal(s.calls.length, 1, '달라진 것이 없으면 다시 받지 않는다');
  s.ctx.state = { ...state, managed: [{ id: 7, kind: 'nudge', role: 'muse', at: T }] };
  s.box.terms = [term({ due: T + 2 * hour })];
  assert.equal(await s.dueSync(), true);
  assert.equal(s.calls.length, 2, '이음이 다시 불렀으면 새로 받는다');
  assert.deepEqual([...s.dueLines(7)], ['뮤즈 16:00까지 · 안 오면 16:30쯤 다른 비서에게 넘김']);
  s.ctx.state = { ...s.ctx.state, jobs: [job(7), job(8, { duet: null })] };
  assert.equal(await s.dueSync(), false, '받았지만 같은 내용이면 다시 그리지 않는다');
  assert.equal(s.calls.length, 3);
  s.ctx.state = { ...s.ctx.state, jobs: [job(7, { muse: '결과' }), job(8, { duet: null })] };
  s.box.terms = [];
  assert.equal(await s.dueSync(), true, '결과가 오면 기한이 사라진다');
  assert.deepEqual([...s.dueLines(7)], []);
  // 열린 업무가 없으면 받지 않고 비운다
  const done = care({ jobs: [job(7, { muse: '결과' }, { final: '보고' })], managed: [] }, { terms: [term()] });
  assert.equal(await done.dueSync(), false);
  assert.deepEqual(done.calls, []);
  // 피클 화면과 체험판에서는 받지 않는다
  for (const other of [care(state, { role: 'pickle', terms: [term()] }), care(state, { demo: true, terms: [term()] })]) {
    assert.equal(await other.dueSync(), false);
    assert.deepEqual(other.calls, []);
    assert.equal(other.dueChip(7), '');
  }
  // 같은 때 두 번 불러도 한 번만 받는다
  const twice = care(state, { terms: [term()] });
  assert.deepEqual(await Promise.all([twice.dueSync(), twice.dueSync()]), [true, true]);
  assert.equal(twice.calls.length, 1);
});

test('기한 받기 · 기한을 모르는 서버나 끊긴 인터넷에도 조용하고, 이상한 줄은 버린다', async () => {
  const state = { jobs: [job(7)], managed: [], care: [] };
  const old = care(state, { fail: Object.assign(Error('알 수 없는 요청입니다.'), { status: 400 }) });
  assert.equal(await old.dueSync(), false);
  old.ctx.state = { ...state, managed: [{ id: 7, kind: 'nudge', role: 'muse', at: T }] };
  assert.equal(await old.dueSync(), false);
  assert.equal(old.calls.length, 1, '모르는 서버에는 다시 묻지 않는다');
  assert.deepEqual(old.toasts, []);
  assert.equal(old.dueSigns(7) + old.dueChip(7), '');
  const cut = care(state, { terms: [term()], fail: TypeError('fetch failed') });
  assert.equal(await cut.dueSync(), false);
  assert.deepEqual(cut.toasts, []);
  cut.box.fail = null;
  assert.equal(await cut.dueSync(), true, '인터넷이 끊겼던 것은 다음에 다시 받는다');
  assert.equal(cut.calls.length, 2);
  const junk = care(state, { terms: [term(), term({ role: 'nobody' }), term({ id: 8, due: null }), null, 'x', term({ id: '9' })] });
  await junk.dueSync();
  assert.deepEqual([...junk.dueLines(7)], ['뮤즈 15:00까지 · 안 오면 16:30쯤 다른 비서에게 넘김']);
  assert.deepEqual([...junk.dueLines(8)], []);
  const none = care(state, { terms: null });
  assert.equal(await none.dueSync(), false);
  assert.deepEqual([...none.dueLines(7)], []);
});

test('기한 줄 · 언제까지 기다리고 그 뒤에 어떻게 하는지 비서마다 한 줄로 적는다', async () => {
  const state = { jobs: [job(7, { muse: null, dots: null }), job(8, { duet: null })], managed: [], care: [] };
  const s = care(state, { terms: [term(), term({ role: 'dots', due: T + 2 * hour, hand: T + 3.5 * hour, ask: true }), term({ id: 8, role: 'duet', due: T + 20 * hour, hand: null })] });
  await s.dueSync();
  assert.deepEqual([...s.dueLines(7)], ['뮤즈 15:00까지 · 안 오면 16:30쯤 다른 비서에게 넘김', '닷츠 16:00까지 · 안 오면 17:30쯤 넘길지 물음']);
  assert.deepEqual([...s.dueLines(8)], ['듀엣 12. 30. 10:00까지'], '넘길 때를 모르면 그 말은 뺀다. 다른 날이면 날짜도 적는다');
  assert.deepEqual([...s.dueLines(9)], []);
  // 기한이 지난 뒤
  assert.deepEqual([...s.dueLines(7, T + 1.5 * hour)], ['뮤즈 기한 지남(15:00) · 16:30쯤 다른 비서에게 넘김', '닷츠 16:00까지 · 안 오면 17:30쯤 넘길지 물음']);
  assert.deepEqual([...s.dueLines(7, T + 3 * hour)], ['뮤즈 기한 지남(15:00) · 곧 다른 비서에게 넘김', '닷츠 기한 지남(16:00) · 17:30쯤 넘길지 물음']);
  // 업무 자세히에 붙는 줄
  assert.equal(s.dueSigns(7), '<small class="care-sign">기한 · 뮤즈 15:00까지 · 안 오면 16:30쯤 다른 비서에게 넘김</small><small class="care-sign">기한 · 닷츠 16:00까지 · 안 오면 17:30쯤 넘길지 물음</small>');
  assert.equal(s.dueSigns(9), '');
});

test('기한 표시 · 업무 목록에는 가장 이른 기한 하나만 작게 보인다', async () => {
  const state = { jobs: [job(7, { muse: null, dots: null }), job(8, { duet: null })], managed: [], care: [] };
  const s = care(state, { terms: [term({ role: 'dots', due: T + 2 * hour }), term(), term({ id: 8, role: 'duet', due: T - 60 })] });
  await s.dueSync();
  assert.equal(s.dueChip(7), '<span class="job-due">15:00까지</span>');
  assert.equal(s.dueChip(8), '<span class="job-due is-late">기한 지남</span>');
  assert.equal(s.dueChip(9), '');
  assert.deepEqual({ ...s.dueTag([7], 'dots') }, { text: '16:00까지', late: false }, '작업실은 그 비서의 기한만 본다');
  assert.deepEqual({ ...s.dueTag([8, 7], 'muse') }, { text: '15:00까지', late: false });
  assert.equal(s.dueTag([7], 'duet'), null);
  assert.deepEqual({ ...s.dueTag([7], null, T + 1.5 * hour) }, { text: '기한 지남', late: true });
});

// ── ui/office.js ──
function room(extra = {}) {
  // 작업실은 선반을 여닫을 때 주소의 자리 이름을 본다
  const ctx = { names, labels, workers: labels.filter((k) => k !== 'pickle'), location: { hash: '#office', pathname: '/room' }, history: { replaceState() {} }, ...extra };
  runInNewContext(read('ui/office.js') + '\nthis.ui={officeView,officeReact,office:typeof office==="undefined"?null:office};', ctx);
  return ctx.ui;
}
const probe = { linked: (a) => !!a.on, lost: (a) => !!a.broken };
const agents = (on) => labels.map((role) => ({ role, on: on.includes(role) }));

test('작업실 · 일하는 비서 자리에 기한을 적고, 기한을 모르면 자리 모양이 예전과 같다', () => {
  const { officeView, officeReact } = room();
  const board = { agents: agents(['pickle', 'duet', 'dots']), role_off: [], jobs: [job(7, { duet: null, grok: null }), job(8, { duet: null }), job(9, { dots: null })] };
  const asked = [];
  const due = (ids, role) => { asked.push([[...ids], role]); return role === 'duet' ? { text: '15:00까지', late: false } : role === 'dots' ? { text: '기한 지남', late: true } : null; };
  const rows = officeView(board, [], probe, due), seat = (k) => rows.find((r) => r.k === k);
  assert.deepEqual([seat('duet').mood, seat('duet').tag, seat('duet').due, seat('duet').late], ['work', '일하는 중', '15:00까지', false]);
  assert.deepEqual([seat('dots').due, seat('dots').late], ['기한 지남', true]);
  assert.deepEqual(asked.find(([, role]) => role === 'duet'), [[7, 8], 'duet'], '그 비서가 맡은 일을 모두 보고 가장 이른 기한을 고른다');
  assert.ok(!('due' in seat('grok')) && !('due' in seat('pickle')) && !('due' in seat('muse')), '문 밖이거나 일이 없는 비서에게는 적지 않는다');
  const plainRows = officeView(board, [], probe);
  assert.deepEqual(Object.keys(plainRows[1]), ['k', 'place', 'mood', 'say', 'tag', 'note', 'jobs', 'job', 'room']);
  assert.deepEqual({ ...officeReact(plainRows, rows, [], []) }, {}, '기한이 생긴 것만으로는 몸짓을 하지 않는다');
});

test('작업실 · 자리의 아랫줄을 기한으로 바꿔 줄 수가 늘지 않고, 누르면 카드에도 보인다', async () => {
  // 화면은 접속한 적이 있는 비서를 들어와 있다고 본다
  const board = { agents: agents(['pickle', 'duet', 'dots']).map((a) => (a.on ? { ...a, monitor: { last_seen: 1 } } : a)), role_off: [], jobs: [job(7, { duet: null }), job(9, { dots: null })] };
  const { office } = room({
    state: board, DEMO: false, mode: 'office', isOwner: () => true, h: (s) => String(s), avatar: () => '', icon: () => '',
    pageHead: (title) => '<h1>' + title + '</h1>', knowledge: { card: () => '' }, modal: { open: false }, render() {},
    dueTag: (ids, role) => (role === 'duet' ? { text: '15:00까지', late: false } : role === 'dots' ? { text: '기한 지남', late: true } : null),
  });
  const html = office.page();
  assert.match(html, /data-id="duet" aria-label="듀엣, 업무 7 하는 중, 15:00까지"[\s\S]*?<b>듀엣<\/b><span class="of-say of-due">15:00까지<\/span><\/button>/);
  assert.match(html, /data-id="dots" aria-label="닷츠, 업무 9 하는 중, 기한 지남"[\s\S]*?<span class="of-say of-due of-late">기한 지남<\/span>/);
  assert.match(html, /data-id="muse"[\s\S]*?<span class="of-say">아직 안 옴<\/span>/, '다른 자리는 그대로다');
  assert.equal([...html.matchAll(/class="of-say/g)].length, 6, '자리마다 아랫줄은 하나다');
  await office.click({ dataset: { value: 'pick', id: 'duet' } });
  assert.match(office.page(), /<aside class="of-card"[\s\S]*?<p>업무 7 하는 중<\/p><p>기한 15:00까지<\/p>/);
});

// ── ui/app.js ──
function form(extra = {}) {
  const ctx = { names, role: 'owner', state: null, workers: labels.filter((k) => k !== 'pickle'), expandedPanels: new Set(), collapsedPanels: new Set(), forOwner: (a) => a, orderPicker: (name) => '<input type="hidden" name="' + name + '">', ...extra };
  runInNewContext(['mainRole', 'mainName', 'jbFoldOpen', 'jbFold', 'jobChips', 'jobFold', 'waitTimes', 'waitLabel', 'waitSetup', 'waitFixed', 'waitPick', 'orderPick', 'jobChoices', 'flowSetup', 'planOptions'].map(cut).join('\n') +
    '\nthis.ui={waitLabel,waitSetup,waitFixed,waitPick,jobChoices,flowSetup,planOptions};', ctx);
  return ctx.ui;
}

test('새 업무 · 기다리는 시간은 네 가지에서 고르고, 접은 줄에 고른 값이 보인다', () => {
  const ui = form();
  const html = ui.waitSetup();
  assert.match(html, /<details class="fold jb-pick" data-panel="new-wait"><summary><span>기다리는 시간<\/span><small id="now-wait">2시간<\/small><\/summary>/, '접혀 있다');
  assert.deepEqual([...html.matchAll(/<input type="radio" name="delay_minutes" value="(\d+)"( checked)?><span>([^<]+)<\/span>/g)].map((m) => [m[1], !!m[2], m[3]]),
    [['30', false, '30분'], ['120', true, '2시간'], ['360', false, '6시간'], ['1440', false, '하루']]);
  assert.match(html, /비서 한 명을 기다리는 시간입니다\. 지나면 이음이 다시 부르고, 그래도 안 오면 다른 비서에게 넘깁니다\./);
  assert.doesNotMatch(html, /type="number"|style=|늦음으로 표시/);
  // 네 가지에 없는 값(예전에 적어 둔 숫자)도 읽기 쉬운 말로 적는다
  assert.deepEqual([90, 60, 2880, 1440, 30].map(ui.waitLabel), ['90분', '1시간', '2일', '하루', '30분']);
});

test('새 업무 · 기다리는 시간은 동시에 하든 차례대로 하든, 피클에게 맡기든 고를 수 있다', () => {
  const ui = form();
  for (const [name, html] of [['내가 고르기', ui.flowSetup()], ['피클에게 맡기기', ui.planOptions()]]) {
    assert.equal([...html.matchAll(/data-panel="new-wait"/g)].length, 1, name);
    assert.match(html, /일하는 순서[\s\S]*기다리는 시간/, name);
    assert.equal([...html.matchAll(/name="delay_minutes"/g)].length, 4, name);
    assert.doesNotMatch(html, /disabled|type="number"|늦음으로 표시|10,080/, name);
  }
  assert.doesNotMatch(ui.flowSetup().match(/<div id="flow-options"[\s\S]*?<\/div>/)[0], /delay_minutes/, '차례대로를 골라야만 보이는 칸 안에 두지 않는다');
  // 관리자가 이미 정해 둔 시간은 피클 화면에서 고르는 칸 대신 글로 보인다(서버도 그 값을 쓴다)
  const fixed = ui.flowSetup(360);
  assert.match(fixed, /<p class="tip">기다리는 시간: 6시간 \(관리자가 정함\)<\/p>/);
  assert.doesNotMatch(fixed, /name="delay_minutes"|new-wait/);
  assert.equal(ui.waitFixed(null) + ui.waitFixed(undefined) + ui.waitFixed(0), '');
  assert.match(app, /plan\?\.workflow \? planFlow \+ waitFixed\(plan\.delay_minutes\) : flowSetup\(plan\?\.delay_minutes\)/);
});

test('새 업무 · 고른 기다리는 시간을 접은 줄에 적고, 등록할 때 숫자로 보낸다', () => {
  const ui = form();
  const nodes = {}, node = (id) => (nodes[id] ||= { textContent: '' });
  const f = { querySelector: (s) => node(s), querySelectorAll: () => [], elements: { workflow: { value: 'parallel' }, delay_minutes: { value: '360' } } };
  ui.jobChoices(f);
  assert.equal(nodes['#now-wait'].textContent, '6시간');
  assert.equal(nodes['#now-flow'].textContent, '동시에 따로', '다른 줄은 그대로다');
  const get = (v) => (k) => (k === 'delay_minutes' ? v : '');
  assert.deepEqual({ ...ui.waitPick(get('360')) }, { delay_minutes: 360 });
  assert.deepEqual({ ...ui.waitPick(get('30')) }, { delay_minutes: 30 });
  assert.deepEqual({ ...ui.waitPick(get('')) }, {}, '칸이 없는 화면에서는 보내지 않아 서버가 2시간으로 본다');
  for (const bad of ['3', '20000', '12.5', 'abc']) assert.throws(() => ui.waitPick(get(bad)), /기다리는 시간은 5분부터 7일 사이에서 고르세요/, bad);
  // 등록하는 세 길이 모두 고른 값을 보낸다(등록 처리는 화면을 묶어야 돌릴 수 있어 글자로 확인한다)
  assert.match(app, /action: 'create', request_id: f\.dataset\.req[\s\S]{0,260}workflow, \.\.\.waitPick\(get\), dispatch: true/, '피클에게 맡기기');
  assert.match(app, /if \(!plan\.workflow\) \{[\s\S]{0,160}Object\.assign\(body, waitPick\(get\)\)/, '피클이 나눠 맡기기');
  assert.match(app, /const options = \{[^\n]*\.\.\.\(DEMO \? \{\} : waitPick\(get\)\)/, '내가 고르기');
  assert.doesNotMatch(app, /delay_minutes: 120 \}|\[name="delay_minutes"\]'\)\.disabled|지연 기준을 5분부터/);
  assert.match(app, /e\.target\.name === 'delay_minutes'\) return jobChoices\(form\)/);
});

test('업무 자세히 · 기한을 알면 기한 줄을 보이고 늦음 표시 글은 빼며, 모르면 예전 글 그대로다', () => {
  const run = (lines) => {
    const ctx = { names, time: (t) => 'T' + t, h: (s) => String(s).replaceAll('<', '&lt;'), dueLines: () => lines, dueSigns: () => lines.map((s) => '<small class="care-sign">기한 · ' + s + '</small>').join(''),
      careSigns: () => '<small class="care-sign">까닭</small>', nextStep: () => ({ tone: 'is-wait', head: '지금', title: '뮤즈 차례', note: '', actions: '', more: '' }) };
    runInNewContext(['flowFact', 'dueFact', 'stepHtml'].map(cut).join('\n') + '\nthis.ui={flowFact,dueFact,stepHtml};', ctx);
    return ctx.ui;
  };
  const flow = { version: 2, auto_assign: true, active: 'muse', blocked: false, due_at: 900, attempts: 1 };
  const old = run([]);
  assert.equal(old.flowFact({ id: 7, flow }), '버전 2 · 추천 담당 · T900까지 없으면 늦음으로 표시 · 다시 시도 1회');
  assert.equal(old.dueFact({ id: 7 }), null);
  assert.doesNotMatch(old.stepHtml({ id: 7 }), /기한/);
  const known = run(['뮤즈 15:00까지 · 안 오면 16:30쯤 다른 비서에게 넘김', '닷츠 16:00까지']);
  assert.equal(known.flowFact({ id: 7, flow }), '버전 2 · 추천 담당 · 다시 시도 1회');
  assert.deepEqual([...known.dueFact({ id: 7 })], ['기한', '뮤즈 15:00까지 · 안 오면 16:30쯤 다른 비서에게 넘김<br>닷츠 16:00까지'], '차례 없이 함께 하는 업무에도 나온다');
  assert.match(known.stepHtml({ id: 7 }), /<small class="care-sign">까닭<\/small><small class="care-sign">기한 · 뮤즈 15:00까지 · 안 오면 16:30쯤 다른 비서에게 넘김<\/small>/);
  // 처리 기록과 업무 목록에 실제로 붙어 있다
  assert.match(app, /f && \['단계', flowFact\(j\)\],\s*dueFact\(j\),/);
  assert.match(app, /class="job-top">\$\{tag\(j\)\}\$\{typeof dueChip === 'function' \? dueChip\(j\.id\) : ''\}/);
});

test('기한이 오면 · 업무함을 보고 있을 때만 다시 그리고, 적는 중이거나 창이 열려 있으면 그대로 둔다', async () => {
  const run = async (more = {}, changed = true) => {
    let drawn = 0;
    const ctx = { state: {}, mode: 'jobs', jobForm: null, modal: { open: false }, document: { activeElement: null }, render: () => drawn++, dueSync: async () => changed, ...more };
    runInNewContext(cut('dueShow') + '\nthis.go=dueShow;', ctx);
    ctx.go();
    await new Promise((done) => setTimeout(done, 5));
    return drawn;
  };
  assert.equal(await run(), 1);
  assert.equal(await run({}, false), 0, '달라진 것이 없으면 그리지 않는다');
  assert.equal(await run({ mode: 'office' }), 0, '작업실은 스스로 다시 그린다');
  assert.equal(await run({ modal: { open: true } }), 0);
  assert.equal(await run({ jobForm: { handoff: true } }), 0);
  for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) assert.equal(await run({ document: { activeElement: { tagName } } }), 0, tagName);
  assert.equal(await run({ document: { activeElement: { tagName: 'BODY' } } }), 1);
  assert.equal(await run({ dueSync: async () => { throw Error('끊김'); } }), 0, '실패해도 조용하다');
  // 처음 읽을 때와 1분마다 새로 읽을 때 기한도 함께 맞춘다
  assert.match(cut('load'), /render\(\);\s*dueShow\(\);/);
  assert.match(cut('syncOpenBoard'), /render\(\);\s*dueShow\(\);/);
});

// ── ui/autonomy.js ──
function settings(policy = {}) {
  const nodes = new Map();
  const node = (id) => {
    if (!nodes.has(id)) nodes.set(id, { checked: false, value: '', innerHTML: '', outerHTML: '', focus() {}, scrollIntoView() {}, open: false, close() { this.open = false; }, setAttribute() {} });
    return nodes.get(id);
  };
  const modal = node('#modal'), calls = [], diags = [];
  const overview = {
    policy: { enabled: true, compile: true, documents: true, escalate: true, auto_finalize: false, delay: 30, ...policy },
    metrics: { roles: labels.map((role) => ({ role, assigned: 0, accepted: 0, submitted: 0, average_seconds: 0, expected: null, scheduled: null, spoken: 0, debates: 0, files: 0, received: 0 })),
      jobs: { automatic: 0, ready: 0, reported: 0, closed: 0, interventions: 0, unattended: null }, recovery: { recovered: 0, attempted: 0 } },
    claude: { ready: true, connected: false, pending: 0, accepted: 0, failed: 0, last_attempt: null }, dots: { active: 1 }, items: [], cycles: [],
  };
  const ctx = {
    role: 'owner', DEMO: false, mode: 'automation', state: { compose_workspace: 'workspace' }, document: { hidden: false }, modal, URL, location: new URL('https://example.test/room'),
    PROMPTS: JSON.parse(readFileSync('ui/prompts.json', 'utf8')), labels, names, isOwner: () => true, icon: () => '', avatar: () => '', time: String, $: node,
    h: (v) => String(v).replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
    action: (label, op, sym, cls, extra) => `<button class="${cls}" data-action="${op}" ${extra}>${label}</button>`,
    error: (m) => diags.push(m), toast: (m) => diags.push(m), dialog(title, html) { modal.innerHTML = title + html; modal.open = true; },
    async api(path, body) {
      calls.push(plain(body));
      if (body.action === 'overview') return structuredClone(overview);
      if (body.action === 'policy') overview.policy = plain(body.policy);
      return { ok: true };
    },
    async downloadAutonomy() {},
  };
  const hub = runInContext(read('ui/autonomy.js') + '\nautonomy', createContext(ctx));
  hub.panel();
  return { hub, node, modal, calls, diags, html: () => node('#au-panel').outerHTML, click: (auto, extra = {}) => hub.click({ dataset: { auto, ...extra } }) };
}

test('운영 설정 · 물음에 답이 없으면 넘기기는 값을 모르는 서버에서도 켜진 것으로 보이고, 저장하면 함께 보낸다', async () => {
  const f = settings();
  await f.click('toggle');
  assert.match(f.html(), /늦은 일을 이음이 챙기기 켬 · 물음에 답이 없으면 넘기기 켬/);
  await f.click('settings');
  const html = f.modal.innerHTML;
  assert.match(html, /id="au-manage" checked[\s\S]*<b>물음에 답이 없으면 넘기기<\/b><small>켜면 늦은 비서의 일을 넘길지 나에게 물었을 때, 낮 2시간 동안 답이 없으면 이음이 권한 비서에게 넘깁니다\. 넘긴 뒤에도 되돌릴 수 있습니다\.<\/small><\/span>\s*<input type="checkbox" class="od-switch" role="switch" id="au-ask_hand" checked>/);
  assert.match(html, /아래 다섯 가지가 움직이고/, '스위치 수와 설명이 맞는다');
  for (const k of ['enabled', 'compile', 'documents', 'escalate', 'manage', 'ask_hand']) f.node('#au-' + k).checked = true;
  f.node('#au-delay').value = '30';
  await f.click('save');
  // 저장한 뒤에는 현황을 다시 읽으므로 저장 요청만 골라 본다
  const sent = (x) => x.calls.findLast((c) => c.action === 'policy');
  assert.ok(sent(f), f.diags.join(' '));
  assert.equal(sent(f).policy.ask_hand, true);
  assert.equal(sent(f).policy.manage, true);
  // 꺼 둔 값은 꺼진 채로 보이고, 끄면 꺼서 보낸다
  const off = settings({ ask_hand: false, manage: true });
  await off.click('toggle');
  assert.match(off.html(), /물음에 답이 없으면 넘기기 끔/);
  await off.click('settings');
  assert.doesNotMatch(off.modal.innerHTML, /id="au-ask_hand" checked/);
  for (const k of ['enabled', 'compile', 'documents', 'escalate', 'manage']) off.node('#au-' + k).checked = true;
  off.node('#au-delay').value = '30';
  await off.click('save');
  assert.equal(sent(off).policy.ask_hand, false);
});

test('글 · 새로 쓴 글에는 어려운 말과 그림 글자가 없고, 꾸밈은 CSS 파일에만 있다', async () => {
  const hard = /REST|MCP|OAuth|API|폴링|트리거|토큰|커넥터|CLI|D1|Worker|엔드포인트|배정|취합|조회|HTTP|JSON|RAG|\p{Extended_Pictographic}/u;
  const state = { jobs: [job(7, { muse: null, dots: null })], managed: [ask({ auto_at: T + hour }), { id: 41, record: 9, title: '안내문', kind: 'hand', role: 'muse', target: 'duet', why: 'quiet', at: T }], care: [] };
  const s = care(state, { terms: [term(), term({ role: 'dots', ask: true, due: T - 60 })] });
  await s.dueSync();
  const ui = form();
  const texts = [s.careBand(), s.manageBand(), s.dueSigns(7), s.dueChip(7), ui.waitSetup(), ui.waitFixed(90)].map((html) => html.replace(/<[^>]+>/g, ' '));
  for (const text of texts) assert.doesNotMatch(text, hard);
  for (const html of [s.dueSigns(7), s.dueChip(7), ui.waitSetup()]) assert.doesNotMatch(html, /style=/);
  assert.match(read('ui/jobs.css'), /\.job-due \{[^}]*\}\s*\.job-due\.is-late \{/);
  assert.match(read('ui/office.css'), /\.of-due\.of-late \{/);
  assert.doesNotMatch(read('ui/jobs.css'), /delay-field/, '숫자를 적던 칸의 꾸밈은 지운다');
});
