// 메인 비서 바꾸기 화면: ‘피클’ 자리에 맡은 비서 이름을 보이고, 작업실에서 단추로 바꾼다.
// 화면 원본(ui/*.js)을 묶지 않고 바로 읽어 글자로 확인한다. 예) 듀엣 → 뮤즈 → 듀엣(메인) → 나
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = (name) => readFileSync(name, 'utf8').replaceAll('\r\n', '\n');
const app = read('ui/app.js');
// ui/app.js 맨 바깥의 함수나 값 하나를 그대로 꺼낸다. 예) cut('mainName')
const cut = (name) => {
  const m = new RegExp('(?:^|\\n)((?:async )?function ' + name + '\\([\\s\\S]*?\\n}\\n|const ' + name + ' =[\\s\\S]*?;\\n)').exec(app);
  assert.ok(m, 'ui/app.js에 ' + name + '이 없습니다');
  return m[1];
};
const names = { pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록', owner: '관리자' };
const labels = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
const workers = labels.slice(1);
const plain = (x) => JSON.parse(JSON.stringify(x));
const text = (html) => String(html).replace(/<[^>]*>/g, ' ');
// 쉬운 말: 화면에 나오면 안 되는 말
const hard = /REST|MCP|OAuth|API|폴링|트리거|토큰|커넥터|CLI|D1|Worker|엔드포인트|배정|취합|조회|HTTP|JSON|비밀값|소유자|주인/;

// ── ui/app.js: 이름 도우미와 업무함 ──
const helpers = ['mainRole', 'mainName', 'seatName', 'seatFace', 'seatDoes', 'byMain'];
function board(state, { role = 'owner' } = {}) {
  const ctx = {
    names, workers, state, role, DEMO: false, isOwner: () => role === 'owner', canPost: () => ['owner', 'pickle'].includes(role),
    h: (s) => String(s), time: (t) => 'T' + t, now: () => 5000, avatar: (k) => '<i data-face="' + k + '"></i>',
    action: (label, name, _icon, _cls, attrs = '') => '<button data-action="' + name + '" ' + attrs + '>' + label + '</button>',
    careShut: () => false, reportTurn: () => false, reportOnly: () => false, reportDoc: () => null, flowAlert: (j) => !!(j.flow?.blocked || j.flow?.stalled),
    canReview: (j) => !!j.review, readOnlyMuse: () => false, flowCanWrite: () => true, flowControls: () => '', flowMore: () => '', reportProgress: () => '',
    handoffRecipients: () => [], canRequestReport: (j) => !!j.askable, relatedJob: () => '', contentDraftOnly: () => false, contentGoal: () => null,
    complete: (j) => !!j.final,
  };
  runInNewContext([...helpers, 'postingOf', 'whoDoes', 'shareWords', 'shareList', 'ready', 'earlierRoles', 'threadLine', 'howItGoes', 'jobCue', 'flowNextStep', 'nextStep', 'jobLine', 'reportRequest'].map(cut).join('\n') +
    '\nthis.ui={mainRole,mainName,seatName,seatFace,seatDoes,byMain,howItGoes,jobCue,flowNextStep,nextStep,jobLine,reportRequest};', ctx);
  return ctx.ui;
}
const line = (html) => [...html.matchAll(/<li[^>]*><i data-face="(\w+)"><\/i><b>([^<]*)<\/b>(?:<small>([^<]*)<\/small>)?/g)].map((m) => [m[1], m[2], m[3]]);
const flowJob = (active, more = {}) => ({ id: 7, title: '안내문', results: { duet: active === 'duet' ? null : '끝', muse: ['duet', 'muse'].includes(active) ? null : '끝' }, final: null,
  flow: { sequence: ['duet', 'muse', 'pickle'], active, ...more } });

test('이름 도우미 · 값이 없거나 모르는 이름이면 피클이고, 비서가 맡으면 그 이름에 (메인)을 붙인다', () => {
  for (const state of [undefined, null, {}, { main: 'pickle' }, { main: '' }, { main: 'owner' }, { main: 'someone' }]) {
    const ui = board(state);
    assert.deepEqual([ui.mainRole(), ui.mainName(), ui.seatName('pickle'), ui.seatFace('pickle')], ['pickle', '피클', '피클', 'pickle'], JSON.stringify(state));
  }
  const ui = board({ main: 'duet' });
  assert.deepEqual([ui.mainRole(), ui.mainName(), ui.seatName('pickle'), ui.seatFace('pickle')], ['duet', '듀엣(메인)', '듀엣(메인)', 'duet']);
  assert.deepEqual([ui.seatName('duet'), ui.seatName('muse'), ui.seatFace('muse')], ['듀엣', '뮤즈', 'muse'], '자기 일을 하는 자리는 이름 그대로다');
  assert.deepEqual([ui.seatDoes('pickle'), ui.seatDoes('muse'), ui.seatDoes('duet')], ['듀엣(메인)이', '뮤즈가', '듀엣이']);
  assert.equal(board({ main: 'gemini' }).mainName(), '제미나이(메인)');
  assert.equal(board({}).seatDoes('pickle'), '피클이');
  assert.deepEqual([ui.byMain('피클 글', '다른 글'), board({}).byMain('피클 글', '다른 글')], ['다른 글', '피클 글']);
});

test('업무 목록 · ‘피클’ 차례를 맡은 비서 이름으로 적고, 메인이 피클이면 예전 글 그대로다', () => {
  const old = board({}), now = board({ main: 'duet' });
  const cases = [
    [flowJob('pickle'), '피클이 보고할 차례입니다', '듀엣(메인)이 보고할 차례입니다'],
    [flowJob('pickle', { blocked: true }), '피클 단계에서 멈췄습니다', '듀엣(메인) 단계에서 멈췄습니다'],
    [flowJob('pickle', { stalled: true }), '피클 차례가 늦어지고 있습니다', '듀엣(메인) 차례가 늦어지고 있습니다'],
    [flowJob('muse'), '뮤즈 차례입니다', '뮤즈 차례입니다'],
    [flowJob('duet'), '듀엣 차례입니다', '듀엣 차례입니다'],
    [{ id: 8, results: { muse: '끝' }, final: null, automatic: true }, '피클이 보고할 차례입니다', '듀엣(메인)이 보고할 차례입니다'],
    [{ id: 8, results: { muse: '끝' }, final: null, automatic: true, report_requested: true }, '피클에게 보고를 요청했습니다', '듀엣(메인)에게 보고를 요청했습니다'],
    [{ id: 8, results: { muse: null }, final: null, automatic: true }, '뮤즈 결과를 기다리는 중', '뮤즈 결과를 기다리는 중'],
    // 지난 보고는 누가 썼는지 알 수 없어, 메인을 바꾼 뒤에는 이름을 빼고 적는다
    [{ id: 9, results: { muse: '끝' }, final: '보고', lifecycle: 'awaiting_review' }, '피클이 보고했습니다. 확인해 주세요', '최종 보고가 왔습니다. 확인해 주세요'],
    [{ id: 9, results: { muse: '끝' }, final: '보고' }, '피클이 보고했습니다', '최종 보고가 왔습니다'],
  ];
  for (const [j, before, after] of cases) {
    assert.equal(old.jobCue(j), before);
    assert.equal(now.jobCue(j), after);
    assert.doesNotMatch(now.jobCue(j), hard);
  }
});

test('게재할 글 · 보고가 끝나 승인을 기다리는 동안은 업무함에서도 게재로 안내한다', () => {
  const j = { ...flowJob('pickle'), final: '보고', review: true, lifecycle: 'awaiting_review' }, at = (posting, more = {}) => board({ posting }).jobCue({ ...j, ...more });
  assert.deepEqual([at({ 7: 'review' }), at({ 7: 'scheduled' }), at({ 7: 'failed' })], ['게재에서 승인을 기다립니다', '올릴 때를 기다립니다', '올리지 못했습니다. 게재에서 확인하세요']);
  const say = (x) => JSON.stringify(x), next = say(board({ posting: { 7: 'review' } }).nextStep(j)).replaceAll('\\"', '"');
  assert.match(next, /올릴 글을 확인하고 승인하세요[\s\S]*href="#content">콘텐츠 열기/);
  assert.doesNotMatch(next, /완료 확정/);
  assert.match(say(board({}).nextStep(j)), /완료 확정/);
});

test('업무 자세히 · 차례 줄의 마지막 칸에 맡은 비서 이름과 얼굴을 보인다', () => {
  const j = flowJob('muse');
  assert.deepEqual(line(board({}).jobLine(j)), [['duet', '듀엣', '끝냄'], ['muse', '뮤즈', '하는 중'], ['pickle', '피클', '모아서 보고'], ['owner', '나', '확인']]);
  assert.deepEqual(line(board({ main: 'duet' }).jobLine(j)), [['duet', '듀엣', '끝냄'], ['muse', '뮤즈', '하는 중'], ['duet', '듀엣(메인)', '모아서 보고'], ['owner', '나', '확인']],
    '듀엣 → 뮤즈 → 듀엣(메인) → 나');
  assert.deepEqual(line(board({ main: 'grok' }).jobLine(flowJob('pickle'))).map((x) => x.slice(1)), [['듀엣', '끝냄'], ['뮤즈', '끝냄'], ['그록(메인)', '보고할 차례'], ['나', '확인']]);
  // 차례 없이 함께 하는 업무도 같다
  const together = { id: 8, results: { muse: '끝', dots: null }, final: null, automatic: true };
  assert.deepEqual(line(board({ main: 'duet' }).jobLine(together)).map((x) => x[1]), ['뮤즈', '닷츠', '듀엣(메인)', '나']);
  assert.deepEqual(line(board({}).jobLine(together)).map((x) => x[1]), ['뮤즈', '닷츠', '피클', '나']);
  // 맡기면 이렇게 됩니다
  assert.deepEqual(line(board({ main: 'duet' }).howItGoes(true)).map((x) => x.slice(0, 2)), [['owner', '나'], ['duet', '듀엣(메인)'], ['duet', '맡은 비서'], ['duet', '듀엣(메인)'], ['owner', '나']]);
  assert.deepEqual(line(board({}).howItGoes(true)).map((x) => x[1]), ['나', '피클', '맡은 비서', '피클', '나']);
});

test('업무 자세히 · 다음에 할 일도 맡은 비서 이름으로 알린다', () => {
  const old = board({}), now = board({ main: 'duet' });
  const step = (ui, j) => { const s = ui.nextStep(j); return [s.title, s.note]; };
  assert.deepEqual(step(old, flowJob('pickle')), ['피클 차례입니다', '모인 결과로 최종 보고를 씁니다.']);
  assert.deepEqual(step(now, flowJob('pickle')), ['듀엣(메인) 차례입니다', '모인 결과로 최종 보고를 씁니다.']);
  assert.deepEqual(step(now, flowJob('muse')), ['뮤즈 차례입니다', '끝나면 듀엣(메인) 차례입니다.']);
  assert.deepEqual(step(old, flowJob('muse')), ['뮤즈 차례입니다', '끝나면 피클 차례입니다.']);
  // 여럿이 나눠 하는 업무: 하는 동안과 몫이 다 모인 뒤
  const share = (state) => ({ at: 1, pieces: [{ title: '축제 이름', who: 'duet', state: 'done' }, { title: '예산', who: 'dots', state }] });
  const going = old.nextStep(flowJob('duet', { sharing: true, share: share('held') }));
  assert.equal(going.title, '일을 2개로 나눠 함께 하고 있습니다');
  assert.match(text(going.more), /축제 이름.*듀엣 · 끝냄.*예산.*닷츠 · 하는 중/);
  assert.deepEqual(step(now, flowJob('duet', { share: share('done') })), ['몫이 모두 모였습니다', '듀엣이 하나로 합칩니다. 끝나면 듀엣(메인) 차례입니다.']);
  // 지시를 다듬는 업무: 누가 쓰는지, 누구에게 갈지, 안 오면 어떻게 되는지
  const fine = { id: 9, title: '안내문', results: { dots: null }, final: null, flow: { sequence: ['dots', 'pickle'], active: 'dots', refine: { until: 900, then: ['duet', 'gemini'] } } };
  assert.equal(old.nextStep(fine).title, '지시를 다듬고 있습니다');
  assert.match(old.flowNextStep(fine), /듀엣·제미나이에게 저절로 맡깁니다.*T900까지 안 오면 적은 말 그대로/);
  assert.equal(old.jobCue(fine), '닷츠가 지시를 다듬는 중입니다');
  assert.deepEqual(line(old.jobLine(fine)).slice(0, 3).map(([k]) => k), ['dots', 'duet', 'gemini']);
  assert.match(old.flowNextStep({ ...fine, flow: { ...fine.flow, refine: { until: 900, then: [] } } }), /알맞은 비서에게 저절로/);
  assert.equal(now.nextStep(flowJob('pickle', { blocked: true })).title, '듀엣(메인) 단계에서 멈췄습니다');
  assert.equal(now.flowNextStep(flowJob('pickle', { blocked: true, retry_at: 900 })), 'T900부터 듀엣(메인)이 다시 이어 갑니다. 문제를 풀었다면 지금 다시 시도해도 됩니다.');
  const all = { id: 8, results: { muse: '끝' }, final: null, automatic: true };
  assert.deepEqual(step(now, all), ['듀엣(메인)이 보고할 차례입니다', '모인 결과를 확인하고 최종 보고를 씁니다.']);
  assert.deepEqual(step(old, all), ['피클이 보고할 차례입니다', '모인 결과를 확인하고 최종 보고를 씁니다.']);
  assert.deepEqual(step(now, { ...all, results: { muse: null }, created_at: 4000 }), ['뮤즈 결과를 기다리는 중입니다', '모두 모이면 듀엣(메인)이 최종 보고를 씁니다. 30분이 지나도 없으면 다시 요청할 수 있습니다.']);
  // 보고를 부탁하는 단추
  const askable = { ...all, askable: true };
  assert.equal(now.nextStep(askable).note, '듀엣(메인)에게 맡기면 원문과 결과를 비교해 최종 보고를 씁니다.');
  assert.match(now.reportRequest(askable), />듀엣\(메인\)에게 보고 요청<\/button>/);
  assert.match(old.reportRequest(askable), />피클에게 보고 요청<\/button>/);
  assert.equal(now.nextStep({ ...askable, report_requested: true }).title, '듀엣(메인)에게 보고를 요청했습니다');
  // 지난 보고는 이름을 빼고 적는다
  const done = { ...all, final: '보고', review: true, source: '' };
  assert.equal(old.nextStep(done).title, '피클의 보고를 확인하세요');
  assert.equal(now.nextStep(done).title, '최종 보고를 확인하세요');
  assert.equal(now.nextStep({ ...all, final: '보고' }).title, '최종 보고를 마쳤습니다');
  assert.equal(old.nextStep({ ...all, final: '보고' }).title, '피클이 보고를 마쳤습니다');
  for (const j of [flowJob('pickle'), flowJob('muse'), all, askable, done]) assert.doesNotMatch(text(Object.values(now.nextStep(j)).join(' ')), hard);
});

test('새 업무 · 맡기는 글과 순서 미리 보기도 맡은 비서 이름을 쓴다', () => {
  // 등록 화면은 묶어야 돌릴 수 있어 글자로 확인한다
  assert.match(app, /\[\.\.\.\(orderPick\(form\.elements\.order\?\.value, selected\) \|\| selected\), 'pickle'\]\.map\(seatName\)\.join\(' → '\)/, '순서 미리 보기');
  assert.match(app, /\['pickle', mainName\(\) \+ '에게 맡기기 <em>추천<\/em>', '알맞은 비서와 순서를 ' \+ mainName\(\) \+ '이 정합니다'\]/);
  assert.match(app, /handoff \? mainName\(\) \+ '에게 맡기기' : plan \? '비서에게 나눠 맡기기'/);
  assert.match(app, /toast\(mainName\(\) \+ '에게 맡겼습니다\. ' \+ mainName\(\) \+ '이 다음 확인 때 알맞은 비서에게 나눠 맡깁니다\.'\)/);
  assert.match(cut('jobPerson'), /avatar\(seatFace\(k\)\)[\s\S]*seatName\(k\)/);
  assert.doesNotMatch(app, /'피클에게 맡기기|'피클이 정함'|피클이 고름'/);
});

// ── ui/office.js ──
const on = (role, more = {}) => ({ role, on: true, ...more });
// 피클·듀엣·뮤즈는 들어와 있고, 닷츠는 꺼 두었고, 제미나이는 끊겼고, 그록은 아직 연결하지 않았다
const crew = () => [on('pickle'), on('duet'), on('muse'), on('dots'), on('gemini', { broken: true }), { role: 'grok' }];
function room(state, { fail = null, reply = null } = {}) {
  const calls = [], toasts = [], errors = [], dialogs = [], loads = [];
  const modal = { open: false, close() { this.open = false; } };
  const ctx = {
    names, labels, workers, state, DEMO: false, mode: 'office', isOwner: () => true,
    // 작업실은 선반을 여닫을 때 주소의 자리 이름을 본다
    location: { hash: '#office', pathname: '/room' }, history: { replaceState() {} },
    h: (s) => String(s).replaceAll('<', '&lt;'), avatar: () => '', icon: () => '',
    pageHead: (title, note, acts) => '<h1>' + title + '</h1><p>' + note + '</p>' + acts,
    knowledge: { card: () => '' }, modal, render() {},
    automationCenter: { linked: (a) => !!a.on, ended: (a) => !!a.broken },
    dialog: (title, html) => { dialogs.push([title, html]); modal.open = true; },
    api: async (path, body) => {
      calls.push([path, plain(body)]);
      if (fail) throw Error(fail);
      return reply || { ok: true, main: body.role, message: names[body.role] + '에게 맡겼다는 서버의 말' };
    },
    toast: (s) => toasts.push(s), error: (s) => errors.push(s), load: async () => { loads.push(1); },
  };
  runInNewContext(read('ui/office.js') + '\nthis.ui={officeView,office};', ctx);
  return { ...ctx.ui, ctx, calls, toasts, errors, dialogs, loads, modal };
}
const probe = { linked: (a) => !!a.on, lost: (a) => !!a.broken };
const seatOf = (html, k) => new RegExp('<li class="of-crew-row of-crew-(\\w+)" data-crew="' + k + '">[\\s\\S]*?<b>([^<]*)</b>(<small class="of-main">메인</small>)?</button><span class="of-crew-state">([^<]*)</span>').exec(html)?.slice(1).map((x) => x ?? '');
const cardOf = async (r, k) => { await r.office.click({ dataset: { value: 'pick', id: k } }); const html = /<aside class="of-card"[\s\S]*?<\/aside>/.exec(r.office.page())[0]; await r.office.click({ dataset: { value: 'close' } }); return html; };
const buttons = (html) => [...html.matchAll(/<button type="button" class="(\w+)" data-action="office-op" data-value="([\w-]+)"(?: data-id="(\w+)")?>([^<]+)<\/button>/g)].map((m) => [m[4], m[2], m[3] || '']);

test('작업실 자리 · 메인을 맡은 비서가 모아서 보고하는 일과 의논 정리를 하고, 피클은 쉬는 자리로 간다', () => {
  const { officeView } = room({});
  const jobs = [
    { id: 1, title: '모은 글', results: { muse: '끝' }, final: null },
    { id: 2, title: '안내문', results: { duet: null, muse: null }, final: null },
  ];
  const seat = (rows, k) => rows.find((r) => r.k === k);
  const old = officeView({ agents: crew(), role_off: ['dots'], jobs }, [], probe);
  assert.deepEqual([seat(old, 'pickle').place, seat(old, 'pickle').say, seat(old, 'pickle').main], ['bench', '모은 글 보고 정리 중', true]);
  assert.deepEqual(Object.keys(seat(old, 'duet')), ['k', 'place', 'mood', 'say', 'tag', 'note', 'jobs', 'job', 'room'], '메인이 아닌 자리의 모양은 예전과 같다');
  assert.ok(old.every((r) => !('lead' in r)));

  const rows = officeView({ agents: crew(), role_off: ['dots'], jobs, main: 'duet' }, [], probe);
  assert.deepEqual({ ...seat(rows, 'pickle') }, { k: 'pickle', place: 'rest', mood: 'rest', say: '쉬는 중 · 메인은 듀엣', tag: '쉬는 중', note: '', jobs: 0, job: null, room: null, lead: 'duet' });
  assert.deepEqual([seat(rows, 'duet').main, seat(rows, 'duet').mood, seat(rows, 'duet').say, seat(rows, 'duet').tag, seat(rows, 'duet').jobs], [true, 'work', '모은 글 보고 정리 중', '정리하는 중', 2],
    '자기 일도 그대로 맡는다');
  assert.equal(rows.filter((r) => r.main).length, 1);
  assert.deepEqual([seat(rows, 'dots').say, 'lead' in seat(rows, 'dots')], ['쉬는 중', false], '꺼 둔 비서는 그대로다');
  // 자기 일만 있으면 예전처럼 ‘하는 중’
  const own = officeView({ agents: crew(), role_off: [], jobs: [jobs[1]], main: 'duet' }, [], probe);
  assert.deepEqual([seat(own, 'duet').say, seat(own, 'duet').tag], ['안내문 하는 중', '일하는 중']);
  // 의논: 기록 자리(pickle)로 들어간 의논과 정리를 메인이 맡는다
  const talks = [{ id: 5, title: '행사 날짜', status: 'report', participants: ['pickle', 'muse'] }];
  const wrap = officeView({ agents: crew(), role_off: [], jobs: [], main: 'duet' }, talks, probe);
  assert.deepEqual([seat(wrap, 'duet').place, seat(wrap, 'duet').say, seat(wrap, 'duet').room], ['meet', '행사 날짜 의논 정리 중', 5]);
  assert.deepEqual([seat(wrap, 'pickle').place, seat(wrap, 'pickle').room], ['rest', null]);
  const hear = officeView({ agents: crew(), role_off: [], jobs: [], main: 'duet' }, [{ id: 6, title: '장소', status: 'open', participants: ['pickle', 'muse'], parallel: true, pending: ['muse'] }], probe);
  assert.deepEqual([seat(hear, 'duet').mood, seat(hear, 'muse').mood, seat(hear, 'pickle').mood], ['listen', 'talk', 'rest']);
  // 모르는 이름이거나 꺼 둔 비서이면 피클이 메인이다(서버도 그렇게 되돌린다)
  for (const main of ['someone', 'pickle', 'dots']) {
    const back = officeView({ agents: crew(), role_off: ['dots'], jobs, main }, [], probe);
    assert.deepEqual([seat(back, 'pickle').main, seat(back, 'pickle').place, back.filter((r) => r.main).length], [true, 'bench', 1], main);
  }
  // 끊기거나 아직 안 온 메인도 표시는 남는다
  const lost = officeView({ agents: crew(), role_off: [], jobs: [], main: 'gemini' }, [], probe);
  assert.deepEqual([seat(lost, 'gemini').mood, seat(lost, 'gemini').main, seat(lost, 'pickle').lead], ['lost', true, 'gemini']);
});

test('작업실 화면 · 메인 비서에게만 꼬리표를 달고, 피클은 쉬는 중으로 보인다', () => {
  const tag = '<small class="of-main">메인</small>', old = room({ agents: crew(), role_off: ['dots'], jobs: [] }).office.page();
  assert.deepEqual(seatOf(old, 'pickle'), ['idle', '피클', tag, '기다리는 중']);
  assert.deepEqual(seatOf(old, 'duet'), ['idle', '듀엣', '', '기다리는 중']);
  assert.equal([...old.matchAll(/class="of-main"/g)].length, 1);
  const r = room({ agents: crew(), role_off: ['dots'], jobs: [], main: 'duet' }), html = r.office.page();
  assert.deepEqual(seatOf(html, 'duet'), ['idle', '듀엣', tag, '기다리는 중']);
  assert.deepEqual(seatOf(html, 'pickle'), ['rest', '피클', '', '쉬는 중']);
  assert.deepEqual(seatOf(html, 'dots'), ['rest', '닷츠', '', '쉬는 중']);
  assert.equal([...html.matchAll(/class="of-main"/g)].length, 1);
  assert.match(html, /쉬는 중 2명/);
  assert.doesNotMatch(html, /style=/, '꾸밈은 CSS 파일에만 둔다');
  assert.doesNotMatch(text(html), hard);
});

test('작업실 카드 · 비서의 상태에 따라 메인 단추가 달라진다', async () => {
  const r = room({ agents: crew(), role_off: ['dots'], jobs: [], main: 'duet', role_switchable: workers });
  const main = (html) => buttons(html).filter(([, value]) => value === 'main');
  // 지침 보기와 연결 설정은 어느 비서 카드에나 맨 끝에 있다. 나머지 단추만 견준다
  const own = (html) => buttons(html).filter(([, value]) => !['skill', 'setup'].includes(value));
  const tail = (html, k) => assert.deepEqual(buttons(html).slice(-2), [['지침 보기', 'skill', k], ['연결 설정', 'setup', k]]);
  // 들어와 있고 켜진 비서(메인 아님)
  const muse = await cardOf(r, 'muse');
  assert.deepEqual(main(muse), [['메인으로 삼기', 'main', 'muse']]);
  // 지금 메인인 비서
  const duet = await cardOf(r, 'duet');
  assert.deepEqual(main(duet), [['피클에게 돌려주기', 'main', 'pickle']]);
  assert.match(duet, /<p class="of-tip">메인 비서입니다\. 일 나누기와 모아서 보고를 맡습니다<\/p>/);
  assert.ok(buttons(duet).some(([label]) => label === '일 맡기기'), '자기 일도 그대로 받는다');
  // 쉬는 피클
  const pickle = await cardOf(r, 'pickle');
  assert.deepEqual(own(pickle), [['다시 메인으로 삼기', 'main', 'pickle']], '깨우기 단추는 없다');
  tail(pickle, 'pickle');
  assert.match(pickle, /<h2>피클<\/h2><p>쉬는 중 · 메인은 듀엣<\/p>/);
  assert.match(pickle, /<p class="of-tip">일 나누기와 모아서 보고는 듀엣이 합니다<\/p>/);
  assert.doesNotMatch(pickle, /늘 자리를 지킵니다/);
  // 꺼 둔 비서, 끊긴 비서, 아직 연결하지 않은 비서
  assert.deepEqual(own(await cardOf(r, 'dots')), [['깨우기', 'wake', 'dots']]);
  tail(await cardOf(r, 'dots'), 'dots');
  assert.deepEqual(main(await cardOf(r, 'gemini')), []);
  assert.deepEqual(main(await cardOf(r, 'grok')), []);
  for (const html of [muse, duet, pickle]) {
    assert.doesNotMatch(text(html), hard);
    assert.doesNotMatch(html, /style=/);
  }

  // 메인이 피클이면 피클 카드는 예전과 같고, 들어와 있는 비서에게만 단추가 있다
  const old = room({ agents: crew(), role_off: ['dots'], jobs: [], role_switchable: workers });
  const first = await cardOf(old, 'pickle');
  assert.deepEqual(own(first), []);
  tail(first, 'pickle');
  assert.match(first, /<p class="of-tip">피클은 기록과 보고를 맡아 늘 자리를 지킵니다<\/p>/);
  assert.deepEqual(main(await cardOf(old, 'duet')), [['메인으로 삼기', 'main', 'duet']]);
  assert.deepEqual(main(await cardOf(old, 'dots')), []);
});

test('메인으로 삼기 · 한 번 묻고, 그렇다고 하면 서버에 알린 뒤 서버의 말을 알림으로 보인다', async () => {
  const state = { agents: crew(), role_off: [], jobs: [] };
  const r = room(state, { reply: { ok: true, main: 'muse', message: '뮤즈를 메인 비서로 삼았습니다. 피클은 쉽니다.' } });
  await r.office.click({ dataset: { value: 'main', id: 'muse' } });
  assert.deepEqual(r.calls, [], '묻기 전에는 바꾸지 않는다');
  assert.equal(r.dialogs.length, 1);
  const [title, body] = r.dialogs[0];
  assert.equal(title, '뮤즈를 메인 비서로 삼을까요?');
  assert.match(body, /<p>일 나누기와 모아서 보고를 뮤즈가 합니다\. 피클은 쉽니다\.<\/p>/);
  assert.deepEqual(buttons(body), [['취소', 'main-no', ''], ['메인으로 삼기', 'main-yes', 'muse']]);
  assert.doesNotMatch(body, /style=/);
  assert.doesNotMatch(title + text(body), hard);
  await r.office.click({ dataset: { value: 'main-yes', id: 'muse' } });
  assert.deepEqual(r.calls, [['main', { role: 'muse' }]]);
  assert.deepEqual(r.toasts, ['뮤즈를 메인 비서로 삼았습니다. 피클은 쉽니다.']);
  assert.deepEqual([state.main, r.modal.open, r.loads.length, r.errors.length], ['muse', false, 1, 0], '창을 닫고 새로 읽는다');
  assert.deepEqual(seatOf(r.office.page(), 'muse')[2], '<small class="of-main">메인</small>');

  // 피클에게 돌려주기
  await r.office.click({ dataset: { value: 'main', id: 'pickle' } });
  assert.equal(r.dialogs[1][0], '피클을 다시 메인 비서로 삼을까요?');
  assert.match(r.dialogs[1][1], /<p>일 나누기와 모아서 보고를 다시 피클이 합니다\. 뮤즈는 맡은 일을 그대로 합니다\.<\/p>/);
  assert.deepEqual(buttons(r.dialogs[1][1]), [['취소', 'main-no', ''], ['다시 메인으로 삼기', 'main-yes', 'pickle']]);
  // 받침에 맞춘 말
  await r.office.click({ dataset: { value: 'main', id: 'duet' } });
  assert.equal(r.dialogs[2][0], '듀엣을 메인 비서로 삼을까요?');
  assert.match(r.dialogs[2][1], /일 나누기와 모아서 보고를 듀엣이 합니다\. 피클은 쉽니다\./);
});

test('메인으로 삼기 · 취소하면 그대로이고, 서버가 안 된다고 하면 그 까닭을 보인다', async () => {
  const state = { agents: crew(), role_off: [], jobs: [] };
  const r = room(state, { fail: '듀엣이 아직 연결되지 않았습니다.' });
  await r.office.click({ dataset: { value: 'main', id: 'duet' } });
  await r.office.click({ dataset: { value: 'main-no' } });
  assert.deepEqual([r.calls.length, r.modal.open, 'main' in state], [0, false, false]);
  await r.office.click({ dataset: { value: 'main', id: 'duet' } });
  await r.office.click({ dataset: { value: 'main-yes', id: 'duet' } });
  assert.deepEqual(r.calls, [['main', { role: 'duet' }]]);
  assert.deepEqual(r.errors, ['듀엣이 아직 연결되지 않았습니다.']);
  assert.deepEqual([r.toasts.length, r.loads.length, 'main' in state, r.modal.open], [0, 0, false, true], '창은 열어 둔다');
  // 서버가 말을 주지 않으면 화면이 대신 알린다
  const quiet = room({ agents: crew(), role_off: [], jobs: [] }, { reply: { ok: true, main: 'duet' } });
  await quiet.office.click({ dataset: { value: 'main-yes', id: 'duet' } });
  assert.deepEqual(quiet.toasts, ['듀엣을 메인 비서로 삼았습니다.']);
  // 이름이 아닌 값은 보내지 않는다
  const bad = room({ agents: crew(), role_off: [], jobs: [] });
  await bad.office.click({ dataset: { value: 'main', id: 'owner' } });
  await bad.office.click({ dataset: { value: 'main-yes', id: 'owner' } });
  assert.deepEqual([bad.calls.length, bad.dialogs.length], [0, 0]);
});

test('업무함·의논방 · ‘피클이 …’로 굳어 있던 글도 메인을 맡은 비서 이름을 따른다', () => {
  const debate = read('ui/debate.js');
  // 업무함 맨 위: 듀엣이 메인이면 ‘듀엣(메인)이 비서를 정하는 중’
  assert.match(app, /forOwner\(mainName\(\) \+ '이 비서를 정하는 중', '피클 배정 대기'\)/);
  assert.match(app, /aria-label="\$\{mainName\(\)\}이 나눌 업무"/);
  assert.doesNotMatch(app, /'피클이 비서를 정하는 중'|aria-label="피클이 나눌 업무"/);
  // 의논방 머리글과 자세히 의논하기 화면
  assert.match(debate, /'여러 비서가 번갈아 의견을 내고, ' \+ mainName\(\) \+ '이 하나로 정리합니다'/);
  assert.match(debate, /'주제와 정하고 싶은 것만 적으세요\. 나머지는 ' \+ mainName\(\) \+ '이 알아서 정합니다'/);
  // 지난 보고는 누가 썼는지 기록에 없어, 메인을 바꾼 협업실에서는 이름을 빼고 적는다(byMain)
  assert.match(debate, /byMain\(face\('pickle'\) \+ '피클의 최종 보고', '최종 보고'\)/);
  assert.doesNotMatch(debate, /피클이 하나로 정리합니다|나머지는 피클이 알아서/);
});

test('함께 의논하기 · 정리해 알리는 비서 이름도 메인을 따른다', async () => {
  const r = room({ agents: crew(), role_off: [], jobs: [], main: 'duet' });
  await r.office.click({ dataset: { value: 'talk', id: '' } });
  assert.match(r.dialogs[0][1], /뜻이 모인 것과 남은 차이를 듀엣이 정리해 알려 드립니다\./);
  const old = room({ agents: crew(), role_off: [], jobs: [] });
  await old.office.click({ dataset: { value: 'talk', id: '' } });
  assert.match(old.dialogs[0][1], /뜻이 모인 것과 남은 차이를 피클이 정리해 알려 드립니다\./);
});
