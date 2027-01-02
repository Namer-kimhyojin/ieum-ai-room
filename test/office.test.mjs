// 작업실: 비서들이 한 방에서 일하고 의논하는 화면(ui/office.js). 누가 일하고, 말할 차례이고, 쉬는지를 실제 기록으로 보인다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { fixture, worker, account, owner } from './project-fixture.mjs';

const site = 'https://projects.example';
const names = { owner: '관리자', pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록' };
const labels = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
const pure = () => {
  const ctx = { names, labels, workers: labels.slice(1) };
  runInNewContext(readFileSync('ui/office.js', 'utf8') + ';this.view=officeView;this.talk=officeTalk;this.chat=officeChat;this.act=officeAct;this.react=officeReact;this.call=officeCall;this.flow=officeFlow;this.trip=officeTrip;this.watch=officeWatch;this.storage=officeStorage;this.crew=officeCrew;this.ago=officeAgo;this.line=officeStoreLine;', ctx);
  return ctx;
};
// 결과물 화면의 셈(ui/results.js)
const pureResults = () => {
  const ctx = { names, document: { addEventListener() {} }, knowledgeJob: (j) => String(j?.brief?.request ?? '').startsWith('지식 노트 규칙 (ieum_knowledge)') };
  runInNewContext(readFileSync('shared/brief.js', 'utf8') + readFileSync('ui/results.js', 'utf8') + ';this.shelf=resultsShelf;this.marks=resultsMarks;this.store=resultsStore;this.talk=resultsTalk;', ctx);
  return ctx;
};
// 끝난 의논: 실제 규칙(shared/debate.js)으로 피클의 최종 보고까지 간 방을 표에 넣는다. 예) finalTalk(f.sql, '봄 행사 날짜') → 의논 번호
const talkRules = runInNewContext(readFileSync('shared/debate.js', 'utf8') + '\n;debateRules');
function finalTalk(sql, title, recommendation = '**토요일 오후 2시**에 열고, 먼저 대관을 확인합니다.') {
  let d = talkRules.create('owner', { title, goal: '알맞은 때를 정하세요.', participants: ['pickle', 'duet', 'dots'], rounds: 1, mode: 'free', options: [] }, 1);
  for (const role of ['duet', 'dots']) d = talkRules.apply(d, d.turn, { action: 'speak', text: role + '의 의견입니다.' }, 2 + d.messages.length);
  d = talkRules.apply(d, 'pickle', { action: 'conclude', summary: '평일 저녁과 토요일 오후를 견줬습니다.', agreement: '직장인이 오기 쉬워야 합니다.', dissent: '학생은 평일이 낫습니다.', pending: '대관 날짜 확인', recommendation }, 2 + d.messages.length);
  return Number(sql.prepare('INSERT INTO ieum_debate(owner,participants,turn,status,version,body,request_id,updated) VALUES(?,?,?,?,1,?,?,?)')
    .run(owner, JSON.stringify(d.participants), d.turn ?? null, d.status, JSON.stringify({ room: d }), 'talk-' + title, Math.floor(Date.now() / 1000)).lastInsertRowid);
}
// 끝난 업무: 비서가 결과를 내고 최종 보고까지 나온 업무. 예) finalJob(f, '예산 점검', '남은 예산은 120만 원입니다')
let made = 0;
async function finalJob(f, title, final = '보고합니다') {
  const job = await f.api('/api/jobs', { title, source: title + ' 부탁합니다', roles: ['duet'], request_id: 'flow-' + ++made });
  await f.api('/api/result', { id: job.id, role: 'duet', text: '결과입니다' });
  await f.api('/api/final', { id: job.id, text: final });
  return job;
}
const agents = (on) => labels.map((role) => ({ role, on: on.includes(role) }));
const probe = { linked: (a) => a.on, lost: (a) => !!a.broken };
const seat = (rows, k) => rows.find((r) => r.k === k);

test('작업실 · 꺼 둔 비서는 쉬는 자리, 연결한 적 없는 비서는 문 밖, 나머지는 작업대에 있다', () => {
  const { view } = pure();
  const rows = view({ agents: agents(['pickle', 'duet', 'muse', 'dots']), role_off: ['muse'], jobs: [] }, [], probe);
  assert.deepEqual([...rows].map((r) => r.k), labels, '비서 순서는 늘 같다');
  assert.deepEqual([seat(rows, 'muse').place, seat(rows, 'muse').mood], ['rest', 'rest']);
  assert.deepEqual([seat(rows, 'grok').place, seat(rows, 'grok').mood, seat(rows, 'grok').say], ['door', 'out', '아직 안 왔어요']);
  const called = view({ agents: agents(['pickle']), role_off: [], jobs: [{ id: 1, title: '조사', results: { grok: null }, final: null }] }, [], probe);
  assert.deepEqual([seat(called, 'grok').place, seat(called, 'grok').say], ['door', '불렀지만 아직 안 왔어요'], '일을 받았는데 연결 전이면 그 사실을 알린다');
  assert.deepEqual([seat(rows, 'duet').place, seat(rows, 'duet').mood, seat(rows, 'duet').say], ['bench', 'idle', '기다리는 중']);
  assert.equal(seat(rows, 'duet').tag, '기다리는 중');
});

test('작업실 · 끊긴 비서는 작업대에 남아 도움이 필요하다고 알린다', () => {
  const { view } = pure();
  const list = agents(['pickle', 'duet']);
  list[1].broken = true;
  const duet = seat(view({ agents: list, role_off: [], jobs: [] }, [], probe), 'duet');
  assert.deepEqual([duet.place, duet.mood, duet.say], ['bench', 'lost', '연결이 끊겼어요']);
});

test('작업실 · 맡은 일이 있으면 일하는 중이고, 차례대로 하는 일은 지금 차례인 비서만 일한다', () => {
  const { view } = pure();
  const jobs = [
    { id: 1, title: '행사 안내문', results: { duet: null, dots: '끝' }, final: null },
    { id: 2, title: '예산 점검', results: { duet: null, dots: null }, final: null, flow: { active: 'dots', sequence: ['duet', 'dots'] } },
    { id: 3, title: '지난 일', results: { muse: null }, final: '보고' },
    { id: 4, title: '모은 글', results: { gemini: '끝' }, final: null },
  ];
  const rows = view({ agents: agents(labels), role_off: [], jobs }, [], probe);
  assert.deepEqual([seat(rows, 'duet').mood, seat(rows, 'duet').say, seat(rows, 'duet').jobs], ['work', '행사 안내문 하는 중', 1]);
  assert.deepEqual([seat(rows, 'dots').mood, seat(rows, 'dots').say], ['work', '예산 점검 하는 중']);
  assert.equal(seat(rows, 'muse').mood, 'idle', '보고까지 끝난 일은 세지 않는다');
  assert.deepEqual([seat(rows, 'pickle').mood, seat(rows, 'pickle').say], ['work', '모은 글 보고 정리 중'], '모두 낸 일은 피클이 정리한다');
});

test('작업실 · 의논 중이면 말할 차례인 비서가 먼저 보이고, 나머지는 듣는 중이다', () => {
  const { view } = pure();
  const jobs = [{ id: 1, title: '행사 안내문', results: { duet: null, dots: null }, final: null }];
  const rooms = [
    { id: 7, title: '봄 행사 날짜', status: 'open', participants: ['pickle', 'duet', 'dots', 'grok'], turn: 'duet' },
    { id: 8, title: '끝난 의논', status: 'final', participants: ['pickle', 'muse'], turn: 'muse' },
  ];
  const rows = view({ agents: agents(labels), role_off: [], jobs }, rooms, probe);
  assert.deepEqual([seat(rows, 'duet').mood, seat(rows, 'duet').say], ['talk', '말할 차례 · 봄 행사 날짜'], '말할 차례가 맡은 일보다 먼저다');
  assert.deepEqual([seat(rows, 'dots').mood, seat(rows, 'dots').say], ['work', '행사 안내문 하는 중'], '차례가 아니면 맡은 일을 한다');
  assert.deepEqual([seat(rows, 'grok').mood, seat(rows, 'grok').say], ['listen', '의견 듣는 중 · 봄 행사 날짜']);
  // 의논하는 비서는 모임 탁자로 모이고, 일하는 비서는 작업대에 남는다. 말풍선에는 짧은 말만 쓴다.
  assert.deepEqual([seat(rows, 'duet').place, seat(rows, 'grok').place, seat(rows, 'dots').place, seat(rows, 'muse').place], ['meet', 'meet', 'bench', 'bench']);
  assert.deepEqual([seat(rows, 'duet').tag, seat(rows, 'grok').tag, seat(rows, 'dots').tag], ['말할 차례', '듣는 중', '일하는 중']);
  assert.deepEqual([seat(rows, 'duet').note, seat(rows, 'dots').note], ['봄 행사 날짜', '행사 안내문']);
  assert.equal(seat(rows, 'muse').mood, 'idle', '끝난 의논은 세지 않는다');
  const together = view({ agents: agents(labels), role_off: [], jobs: [] },
    [{ id: 9, title: '표어 정하기', status: 'open', participants: ['pickle', 'duet', 'dots'], parallel: true, pending: ['dots'], turn: 'duet' }], probe);
  assert.equal(seat(together, 'dots').mood, 'talk', '함께 말하는 의논은 아직 말하지 않은 비서가 차례다');
  assert.equal(seat(together, 'duet').mood, 'listen');
});

test('모두 부르기 · 문 밖에 있거나 끊긴 비서만 차례대로 부르고, 꺼 둔 비서와 들어와 있는 비서는 부르지 않는다', () => {
  const { view, call } = pure();
  const list = agents(['pickle', 'duet', 'dots']);
  list[1].broken = true;
  const rows = view({ agents: list, role_off: ['gemini'], jobs: [] }, [], probe);
  assert.deepEqual([...call(rows)], ['duet', 'muse', 'grok'], '끊긴 듀엣, 문 밖의 뮤즈와 그록');
  assert.deepEqual([...call(view({ agents: agents(labels), role_off: [], jobs: [] }, [], probe))], [], '모두 들어와 있으면 부를 비서가 없다');
});

test('몸짓 · 가만히 있는 비서는 모습에 맞는 몸짓을 번갈아 하고, 말하는 중이거나 끊긴 비서는 하지 않는다', () => {
  const { act } = pure();
  const all = (mood) => [...new Set(Array.from({ length: 24 }, (_, n) => act(mood, n)))];
  assert.deepEqual(all('idle').sort(), ['hop', 'look', 'note', 'spin', 'stretch', 'wave']);
  assert.deepEqual(all('listen').sort(), ['look', 'nodding', 'note']);
  assert.deepEqual(all('work').sort(), ['look', 'spark', 'think']);
  assert.deepEqual(all('rest'), ['turn']);
  assert.deepEqual(all('out'), ['peek']);
  for (const mood of ['talk', 'lost', undefined]) assert.deepEqual(all(mood), [null], String(mood));
});

test('반응 · 새로 온 비서는 인사하고, 일을 받으면 놀라고, 끝내면 기뻐하고, 의견을 내면 말한다', () => {
  const { react } = pure();
  const row = (k, place, mood, jobs = 0) => ({ k, place, mood, jobs });
  const before = [row('pickle', 'bench', 'idle'), row('duet', 'door', 'out'), row('muse', 'bench', 'work', 2), row('dots', 'bench', 'idle'), row('gemini', 'rest', 'rest'), row('grok', 'bench', 'idle')];
  const after = [row('pickle', 'bench', 'idle'), row('duet', 'bench', 'idle'), row('muse', 'bench', 'work', 1), row('dots', 'bench', 'work', 1), row('gemini', 'bench', 'idle'), row('grok', 'meet', 'listen')];
  const said = [{ id: 1, role: 'owner', kind: 'system', text: '시작' }, { id: 2, role: 'grok', kind: 'speech', text: '의견' }];
  assert.deepEqual({ ...react(before, after, [said[0]], said) }, { duet: 'hi', muse: 'done', dots: 'new', gemini: 'stretch', grok: 'speak' });
  assert.deepEqual({ ...react(after, after, said, said) }, {}, '달라진 것이 없으면 반응도 없다');
  assert.deepEqual({ ...react([], after, [], said) }, {}, '처음 그릴 때는 반응하지 않는다');
  const broke = after.map((r) => (r.k === 'muse' ? row('muse', 'bench', 'lost', 0) : r));
  assert.equal(react(after, broke, said, said).muse, undefined, '끊겨서 일이 줄어든 것은 기뻐할 일이 아니다');
});

test('말풍선 · 의논에서 오간 말을 최근 네 마디까지 짧게 보이고, 말하는 비서가 바뀔 때마다 좌우로 번갈아 놓는다', () => {
  const { chat } = pure();
  const say = (id, role, text, kind = 'speech') => ({ id, role, kind, text, round: 1 });
  const room = { id: 7, title: '봄 행사 날짜', messages: [say(1, 'owner', '의논을 시작합니다', 'system'), say(2, 'duet', '## 의견\n\n**토요일 오후**가 좋습니다. 가족 단위가 오기 쉽습니다.'),
    say(3, 'dots', '평일 저녁은 직장인이 오기 쉽습니다.'), say(4, 'dots', '다만 준비 시간이 짧습니다.'), say(5, 'duet', '가'.repeat(200)), say(6, 'grok', '둘 다 열어 보는 방법도 있습니다.', 'question')] };
  const lines = [...chat(room)].map((x) => ({ ...x }));
  assert.deepEqual(lines.map((x) => x.k), ['dots', 'dots', 'duet', 'grok'], '알림 글은 빼고 최근 네 마디');
  assert.deepEqual(lines.map((x) => x.side), ['l', 'l', 'r', 'l'], '같은 비서가 이어 말하면 같은 쪽');
  assert.equal(lines[0].text, '평일 저녁은 직장인이 오기 쉽습니다.');
  assert.equal(lines[2].text, '가'.repeat(90) + '…');
  assert.equal([...chat({ ...room, messages: room.messages.slice(0, 2) })][0].text, '의견 토요일 오후가 좋습니다. 가족 단위가 오기 쉽습니다.', '꾸밈 기호는 뺀다');
  assert.deepEqual([...chat({ messages: [] })], []);
  assert.deepEqual([...chat(null)], []);
});

test('작업실 · 함께 의논하기는 진행자 없이 모두 같은 자격으로 말하고 합의를 찾는 방식으로 연다', async (t) => {
  const { talk } = pure();
  const body = talk({ title: '봄 행사 날짜', goal: '평일 저녁과 토요일 오후 중 고릅니다', roles: ['dots', 'duet'], rounds: 2 });
  assert.deepEqual(JSON.parse(JSON.stringify(body)), { action: 'create', title: '봄 행사 날짜', goal: '평일 저녁과 토요일 오후 중 고릅니다',
    participants: ['pickle', 'duet', 'dots'], roles: {}, options: [], mode: 'consensus', rounds: 2, moderated: false, parallel: true, consent: true });
  assert.throws(() => talk({ title: '혼자', goal: '내용', roles: [], rounds: 2 }), /한 명 이상/);
  assert.equal(talk({ title: '가', goal: '나', roles: ['duet'], rounds: 9 }).rounds, 2, '횟수가 이상하면 두 번으로 한다');
  const f = fixture(t);
  const made = await f.api('/api/debate', { ...body, request_id: 'round-1' });
  assert.equal(made.moderated, false);
  assert.equal(made.mode, 'consensus');
  assert.deepEqual([...made.pending].sort(), ['dots', 'duet'], '둘 다 첫 차례에 함께 말한다');
});

const plain = (x) => JSON.parse(JSON.stringify(x));
test('일감 판 · 나눌 차례인 요청은 받음, 하는 일은 진행 중, 보고를 기다리거나 확인할 일은 확인 필요, 끝난 일은 결과물 선반에 놓는다', () => {
  const { flow } = pure();
  const board = {
    plans: [{ id: 3, status: 'pending', title: '콘텐츠 · 봄 소식', roles: ['muse'] }, { id: 2, status: 'done', title: '나눈 요청', roles: ['duet'] }],
    jobs: [
      { id: 1, title: '안내문', results: { duet: null, dots: '끝' }, final: null },
      { id: 2, title: '예산', results: { dots: '끝' }, final: null },
      { id: 4, title: '차례 일', results: { duet: '끝', muse: null }, final: null, flow: { active: 'muse', sequence: ['duet', 'muse', 'pickle'] } },
      { id: 5, title: '보고 차례', results: { duet: '끝' }, final: null, flow: { active: 'pickle', sequence: ['duet', 'pickle'] } },
      { id: 6, title: '확인할 보고', results: { duet: '끝' }, final: '보고', lifecycle: 'awaiting_review' },
      { id: 7, title: '끝난 일', results: { duet: '끝' }, final: '보고', lifecycle: 'closed' },
      { id: 8, title: '그만둔 일', results: { duet: null }, final: null, lifecycle: 'closed' },
    ],
  };
  const rooms = [{ id: 9, title: '날짜 의논', status: 'open', participants: ['pickle', 'duet', 'dots'] }, { id: 10, title: '정리 중 의논', status: 'report', participants: ['pickle', 'muse'] },
    { id: 11, title: '끝난 의논', status: 'final', participants: ['pickle', 'muse'] }, { id: 12, title: '닫은 의논', status: 'closed', participants: ['pickle'] }];
  const got = plain(flow(board, rooms)), line = (list) => list.map((x) => [x.id, x.kind, x.title, x.note]);
  assert.deepEqual(line(got.got), [['plan-3', '콘텐츠', '봄 소식', '나눌 차례']]);
  assert.deepEqual(line(got.doing), [['room-9', '의논', '날짜 의논', '의논 중'], ['job-4', '업무', '차례 일', '뮤즈 차례'], ['job-1', '업무', '안내문', '2명 중 1명 냄']]);
  assert.deepEqual(line(got.check), [['room-10', '의논', '정리 중 의논', '정리 중'], ['job-6', '업무', '확인할 보고', '확인해 주세요'], ['job-5', '업무', '보고 차례', '보고 정리 중'], ['job-2', '업무', '예산', '보고 정리 중']]);
  assert.deepEqual(line(got.done), [['room-11', '의논', '끝난 의논', '끝남'], ['job-7', '업무', '끝난 일', '끝남']]);
  assert.deepEqual(got.doing[0].who, ['duet', 'dots'], '의논은 기록을 맡은 피클을 빼고 적는다');
  assert.deepEqual(plain(flow({}, null)), { got: [], doing: [], check: [], done: [] });
});

test('걸어 다니기 · 일하는 비서는 자기 일감과 책장을 다녀오고, 기다리는 비서는 일감 판과 책장과 선반을 구경하며, 나머지는 제자리다', () => {
  const { trip } = pure(), world = { board: 2, books: 5, done: 1 };
  const go = (r, w, times) => Array.from({ length: times }, (_, i) => { const t = trip(r, w, i + 1); return t ? t.to + (t.get ? '+' + t.get : '') : null; });
  assert.deepEqual(go({ mood: 'work', place: 'bench', job: 12 }, world, 5), ['job-12+paper', null, 'know+book', null, 'job-12+paper']);
  assert.deepEqual(go({ mood: 'work', place: 'bench', job: 12 }, { ...world, books: 0 }, 3), ['job-12+paper', null, 'job-12+paper'], '책이 없으면 책장에 가지 않는다');
  assert.deepEqual(go({ mood: 'idle', place: 'bench' }, world, 7), ['board', null, 'know', null, 'done', null, 'board']);
  assert.deepEqual(go({ mood: 'idle', place: 'bench' }, { board: 0, books: 0, done: 0 }, 3), [null, null, null], '볼 것이 없으면 제자리에 있다');
  for (const r of [{ mood: 'talk', place: 'meet' }, { mood: 'listen', place: 'meet' }, { mood: 'work', place: 'meet', job: null, room: 7 }, { mood: 'rest', place: 'rest' }, { mood: 'out', place: 'door' }, { mood: 'lost', place: 'bench', job: 3 }])
    assert.deepEqual(go(r, world, 4), [null, null, null, null], r.mood + ' ' + r.place);
  assert.deepEqual([trip({ mood: 'work', place: 'bench', job: 12 }, world, 1).act, trip({ mood: 'idle', place: 'bench' }, world, 3).act], ['job', 'book']);
});

test('지켜보기 · 화면이 가려졌거나 자리를 비우면 서버에 묻지 않고, 무거운 전체 조회는 1분에 한 번만 한다', () => {
  const { watch } = pure(), now = 1_000_000;
  // 예) 작업실을 밤새 열어 두면 예전엔 20초마다 전체 조회(하루 4,320번) → 자리를 비우면 멈추고, 보는 동안에도 1분에 한 번
  assert.equal(watch(now, { hidden: true, away: false, stateAt: 0 }), null, '가려진 화면');
  assert.equal(watch(now, { hidden: false, away: true, stateAt: 0 }), null, '자리 비움');
  assert.deepEqual({ ...watch(now, { hidden: false, away: false, stateAt: now - 20000 }) }, { state: false }, '20초 전에 읽었으면 의논만 본다');
  assert.deepEqual({ ...watch(now, { hidden: false, away: false, stateAt: now - 60000 }) }, { state: true }, '1분이 지나면 전체를 다시 읽는다');
  assert.deepEqual({ ...watch(now, { hidden: false, away: false, stateAt: 0 }) }, { state: true });
  // 절약 모드(저장소 한도의 80% 이상)에서는 전체 조회를 5분에 한 번만
  assert.deepEqual({ ...watch(now, { hidden: false, away: false, stateAt: now - 120000, saving: true }) }, { state: false });
  assert.deepEqual({ ...watch(now, { hidden: false, away: false, stateAt: now - 300000, saving: true }) }, { state: true });
});

test('저장소 알림 · 평소에는 몇 %인지만 작게, 80%를 넘거나 5분 점검이 멈추면 까닭과 풀리는 때를 말한다', () => {
  const { storage } = pure(), now = 1_800_000_000;
  const base = { reads: 3100000, limit: 5000000, percent: 62, saving: false, resets: '오전 9시(한국 시각)', beat: { at: now - 180, note: null } };
  assert.deepEqual(JSON.parse(JSON.stringify(storage(base, now))), { chip: '오늘 저장소 62%', warn: [] });
  // 한도를 모르는 설치(ChatGPT Sites)나 옛 서버는 아무것도 보이지 않는다
  assert.deepEqual(JSON.parse(JSON.stringify(storage({ ...base, limit: 0, percent: null, beat: null }, now))), { chip: null, warn: [] });
  assert.deepEqual(JSON.parse(JSON.stringify(storage(undefined, now))), { chip: null, warn: [] });
  const saving = storage({ ...base, percent: 82, saving: true }, now);
  assert.equal(saving.warn.length, 1);
  assert.match(saving.warn[0], /82%/);
  assert.match(saving.warn[0], /5분에 한 번/);
  assert.match(saving.warn[0], /오전 9시/);
  // 5분 점검이 20분 넘게 안 돌았으면 알린다. 예) 25분째
  const late = storage({ ...base, beat: { at: now - 1500, note: 'storage_limit' } }, now);
  assert.match(late.warn[0], /5분 점검이 25분째/);
  assert.match(late.warn[0], /저장소가 쉬는 중/);
  assert.equal(storage({ ...base, beat: { at: now - 600, note: null } }, now).warn.length, 0, '10분은 아직 기다린다');
});

test('작업 현황 · 비서마다 지금 하는 일과 어디까지 왔는지, 오늘과 7일 동안 한 양, 마지막으로 들른 때를 한 줄로 낸다', () => {
  const { view, crew, ago } = pure();
  const board = { agents: agents(['pickle', 'duet', 'muse', 'dots']), jobs: [
    { id: 7, title: '안내문', results: { duet: null, dots: '냄' } },
    { id: 8, title: '차례 일', results: { muse: null, dots: '냄' }, flow: { active: 'muse', sequence: ['dots', 'muse', 'pickle'] } },
  ] };
  const use = { roles: [{ role: 'duet', work: [0, 1, 0, 0, 2, 0, 3], last_check: 1000 - 300 }, { role: 'dots', work: [0, 0, 0, 0, 0, 0, 1], last_check: 1000 - 7200 }] };
  const list = JSON.parse(JSON.stringify(crew(view(board, [], probe), board, use, 1000)));
  assert.deepEqual(list.map((r) => r.k), labels, '비서 순서는 작업실과 같다');
  const of = (k) => list.find((r) => r.k === k);
  assert.deepEqual(of('duet'), { k: 'duet', mood: 'work', state: '일하는 중', doing: '안내문', open: 'job-7', step: '2명 중 1명 냄', today: 3, week: 6, days: [0, 1, 0, 0, 2, 0, 3], seen: '5분 전' });
  assert.deepEqual([of('muse').doing, of('muse').step], ['차례 일', '2단계 가운데 2번째']);
  assert.deepEqual([of('dots').state, of('dots').doing, of('dots').today, of('dots').seen], ['기다리는 중', '', 1, '2시간 전']);
  // 기록이 없는 비서는 0건이고, 들른 때는 비워 둔다
  assert.deepEqual([of('muse').today, of('muse').week, of('muse').seen], [0, 0, '']);
  assert.equal(of('pickle').main, true);
  assert.equal(of('grok').state, '아직 안 옴');
  // 사용량을 아직 읽지 못했으면 한 양을 모른다(0건으로 적지 않는다)
  assert.deepEqual(JSON.parse(JSON.stringify(crew(view(board, [], probe), board, null, 1000))).map((r) => r.today), [null, null, null, null, null, null]);
  assert.deepEqual([ago(1000, 990), ago(1000, 1000 - 59 * 60), ago(1000 + 86400 * 3, 1000), ago(1000, 0)], ['방금', '59분 전', '3일 전', '']);
});

test('작업실 화면 · 작업 현황 판에 비서마다 하는 일과 오늘 한 양이 보이고, 하는 일을 누르면 그 일감이 열린다', async (t) => {
  const f = fixture(t);
  for (const role of ['duet', 'dots']) await f.api('/role-api/state', undefined, await f.browser(role));
  const job = await f.api('/api/jobs', { request_id: 'crew-1', title: '안내문 다듬기', source: '원문', roles: ['duet', 'dots'] });
  await f.api('/api/dispatch', { id: job.id, confirm: true });
  const who = f.sql.prepare('SELECT owner FROM ieum_job LIMIT 1').get().owner;
  const day = new Date((Math.floor(Date.now() / 1000) + 9 * 3600) * 1000).toISOString().slice(0, 10);
  f.sql.prepare("INSERT INTO ieum_role_usage(owner,role,day,checks,ready,done,last_check) VALUES(?,'duet',?,4,2,3,?) ON CONFLICT(owner,role,day) DO UPDATE SET done=3").run(who, day, Math.floor(Date.now() / 1000) - 120);
  const ui = await screen(f);
  await ui.settle(() => /오늘 3건/.test(ui.html()));
  const crew = part(ui.html(), 'of-crew"');
  assert.match(crew, /aria-label="비서별 작업 현황"/);
  assert.match(crew, /오늘 한 일 <small>모두 3건<\/small>/);
  const duet = crew.split('data-crew="duet"')[1].split('</li>')[0];
  assert.match(duet, /듀엣/);
  assert.match(duet, /일하는 중/);
  assert.match(duet, new RegExp(`data-action="office-op" data-value="thing" data-id="job-${job.id}"[^>]*>안내문 다듬기`));
  assert.match(duet, /2명 중 0명 냄/);
  assert.match(duet, /<b>오늘 3건<\/b><small>7일 3건<\/small>/);
  assert.match(duet, /usage-bars/);
  assert.match(duet, /분 전 다녀감|방금 다녀감/);
  const grok = crew.split('data-crew="grok"')[1].split('</li>')[0];
  assert.match(grok, /아직 안 옴/);
  assert.match(grok, /오늘 0건/);
  assert.doesNotMatch(ui.html(), / style="/);
  // 하는 일을 누르면 그 줄 아래에 그 일감이 열린다
  await ui.click('thing', 'job-' + job.id);
  assert.match(part(ui.html(), 'of-side'), /^"><aside class="of-card" aria-label="안내문 다듬기"/);
});

async function screen(f, hash = '#office') {
  let busy = 0; // 아직 답을 기다리는 요청 수. 시험을 끝내기 전에 idle()로 다 받는다
  const js = await (await worker.fetch(new Request(site + '/app.js'), {})).text();
  const nodes = new Map(), saved = new Map(), log = { toasts: [], replaced: [] }, heard = {};
  // 가짜 양식: fields에 적은 값을 읽는다. 예) { id: 'review', dataset: { id: '3', operation: 'confirm' }, fields: { keep: 'yes' } }
  class FakeForm { constructor(form) { this.f = form?.fields || {}; } get(k) { const v = this.f[k]; return (Array.isArray(v) ? v[0] : v) ?? null; } getAll(k) { return [].concat(this.f[k] ?? []); } }
  const node = (s) => {
    if (!nodes.has(s)) nodes.set(s, { innerHTML: '', textContent: '', open: false, disabled: false, hidden: false, value: '', dataset: {}, style: {},
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, showModal() { this.open = true; }, close() { this.open = false; },
      setAttribute() {}, removeAttribute() {}, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], focus() {}, scrollIntoView() {}, closest: () => null, append() {}, remove() {} });
    return nodes.get(s);
  };
  const location = new URL('/room' + hash, site);
  const ctx = {
    document: { querySelector: node, querySelectorAll: () => [], addEventListener(type, fn) { (heard[type] ||= []).push(fn); }, getElementById: () => null, createElement: () => node('made'), hidden: false, activeElement: null },
    location, URLSearchParams, setTimeout() {}, clearTimeout() {}, setInterval() {}, crypto, Blob, TextEncoder, URL, FormData: FakeForm,
    localStorage: { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v), removeItem: (k) => saved.delete(k) },
    navigator: { clipboard: { writeText: async () => {} }, userAgent: 'Windows NT 10.0' },
    window: { addEventListener() {}, scrollTo() {}, getSelection: () => null }, history: { replaceState: (a, b, to) => { log.replaced.push(to); location.hash = new URL(to, site).hash; } },
    fetch: async (url, o = {}) => { busy++; try { return await worker.fetch(new Request(site + url, { ...o, headers: { ...o.headers, Origin: site, ...account(owner) } }), f.env); } finally { busy--; } },
  };
  await runInNewContext('this.now=()=>({mode,off:state?.role_off,pick,life:(id)=>state.jobs.find((j)=>j.id===id)?.lifecycle});this.fill=(s)=>ask.fill(s);this.know=()=>results.load();this.visit=(hash)=>{location.hash=hash;results.show("shelf");switchBoard("office");};this.refresh=()=>office.refresh();this.reload=()=>load();this.seek=(value)=>results.input({id:"rs-find",value});this.choose=(id,on)=>results.choose(id,on);this.look=(id)=>{pick=id;mobileDetail=true;draw();};' + js, ctx);
  const say = ctx.toast;
  ctx.toast = (s) => { log.toasts.push(s); say(s); };
  const html = (s = '#root') => node(s).innerHTML;
  const settle = async (ok) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 10)); };
  await settle(() => html().includes(hash === '#jobs' ? 'board-top' : hash === '#results' ? 'rs-page' : 'of-crew'));
  // 양식 내기: 화면이 듣고 있는 submit을 그대로 부른다
  const submit = (form) => heard.submit.find((fn) => String(fn).includes("f.id === 'review'"))({ preventDefault() {}, target: { querySelector: () => ({ disabled: false }), ...form } });
  const idle = async () => { for (let i = 0; i < 3000 && busy; i++) await new Promise((r) => setTimeout(r, 10)); };
  return { ctx, html, log, settle, idle, submit, click: (value, id) => ctx.click({ dataset: { action: 'office-op', value, id } }), ask: (value, id) => ctx.click({ dataset: { action: 'ask-op', value, id } }),
    res: (value, id, more = {}) => ctx.click({ dataset: { action: 'results-op', value, id: id === undefined ? undefined : String(id), ...more } }) };
}
const part = (html, cls) => html.split('class="' + cls)[1]?.split('</section>')[0] || '';

test('작업실 화면 · 움직이는 모습은 3D 현황판 한 곳에만 있고, 작업실에는 비서별 한 일과 들어가는 단추만 둔다', async (t) => {
  const f = fixture(t);
  await f.api('/api/roleswitch', { action: 'set', role: 'muse', enabled: false });
  const ui = await screen(f), html = ui.html(), [inside, away] = part(html, 'of-crew"').split('class="of-crew-away"');
  assert.equal(ui.ctx.now().mode, 'office');
  assert.match(html, /data-action="office"[^>]*aria-current="page"[^>]*>.*?작업실/s, '메뉴에서 지금 화면으로 표시한다');
  assert.match(html, /data-action="stage-op" data-value="open">3D 현황판</);
  // 예전 2D 그림판(일감 판 · 작업대 · 모임 탁자 · 선반 · 문 밖)은 그리지 않는다
  assert.doesNotMatch(html, /of-stage|of-seat|of-board|of-bench|of-meet|of-door|of-done|of-know/);
  assert.doesNotMatch(readFileSync('ui/office.css', 'utf8') + readFileSync('ui/office.js', 'utf8'), /of-stage|of-seat|of-bench|startViewTransition/, '쓰지 않는 그림과 꾸밈도 남기지 않는다');
  assert.match(inside, /data-crew="muse"[\s\S]*?쉬는 중/, '꺼 둔 뮤즈');
  assert.match(away, /data-crew="duet"/, '연결한 적 없는 듀엣');
  assert.doesNotMatch(html, / style="/, '꾸밈은 CSS로만 한다');
  const words = html.split('class="of-page')[1].replace(/<[^>]+>/g, ' ');
  assert.doesNotMatch(words, /REST|MCP|OAuth|API|폴링|트리거|토큰|커넥터|CLI|D1|Worker|엔드포인트|배정|취합|조회|HTTP|JSON/, '쉬운 말만 쓴다');
});

test('작업실 화면 · 비서를 누르면 할 수 있는 일이 나오고, 쉬게 하기와 깨우기가 실제로 켜고 끈다', async (t) => {
  const f = fixture(t), ui = await screen(f);
  await ui.click('pick', 'dots');
  assert.match(ui.html(), /class="of-card"[^>]*>.*?닷츠.*?data-value="connect".*?data-value="rest"/s, '연결 전에는 연결하기가 먼저 나온다');
  await ui.click('rest', 'dots');
  await ui.settle(() => /of-crew-rest" data-crew="dots"/.test(ui.html()));
  assert.deepEqual([...ui.ctx.now().off], ['dots']);
  assert.match(ui.html(), /of-crew-rest" data-crew="dots"/);
  await ui.click('pick', 'dots');
  assert.match(ui.html(), /class="of-card"[^>]*>.*?data-value="wake"/s);
  assert.doesNotMatch(ui.html().split('class="of-card"')[1].split('</aside>')[0], /data-value="rest"/, '쉬는 비서에게는 깨우기만 보인다');
  await ui.click('wake', 'dots');
  await ui.settle(() => !ui.ctx.now().off.length);
  assert.deepEqual([...ui.ctx.now().off], []);
  await ui.click('pick', 'pickle');
  assert.doesNotMatch(ui.html().split('class="of-card"')[1].split('</aside>')[0], /data-value="rest"/, '피클은 쉬게 할 수 없다');
});

test('작업실 화면 · 메뉴를 줄이며 가려진 기능으로 가는 바로 가기가 있고, 비서 카드에서 지침과 연결 설정을 연다', async (t) => {
  const f = fixture(t), ui = await screen(f);
  const quick = ui.html().split('class="of-quick"')[1]?.split('</nav>')[0] || '';
  for (const [href, label] of [['#operations-skills', '비서 지침'], ['#operations', '비서 연결'], ['#operations-ways', 'PC 연결 도구'], ['#operations-activity', '활동 기록'],
    ['#operations-storage', '파일 보관함'], ['#operations-security', '보안'], ['#operations-update', '업데이트'], ['/guide', '사용 안내']])
    assert.match(quick, new RegExp('href="' + href + '"[^>]*>' + label + '<'), label);
  assert.match(quick, /data-pause="open"/, '일시정지도 첫 화면에서 누른다');
  assert.doesNotMatch(quick, / style=/, '꾸밈은 CSS 파일에만 둔다');
  assert.doesNotMatch(ui.html(), /오늘 저장소/, '저장소 사용량은 협업 운영 → 활동 기록에서 본다');
  await ui.click('pick', 'duet');
  const card = ui.html().split('class="of-card"')[1].split('</aside>')[0];
  assert.match(card, /data-value="skill" data-id="duet"[^>]*>지침 보기/);
  assert.match(card, /data-value="setup" data-id="duet"[^>]*>연결 설정/);
});

test('작업실 화면 · 함께 의논하기를 누르면 주제만 적는 창이 열리고, 연 의논과 오간 말이 비서를 거쳐 보인다', async (t) => {
  const f = fixture(t), ui = await screen(f);
  await ui.click('talk');
  const form = ui.html('#modal');
  assert.match(form, /<form id="office-talk"/);
  assert.match(form, /name="title"[^>]*required/);
  assert.match(form, /name="roles" value="duet"/);
  assert.doesNotMatch(form, /name="roles" value="pickle"/, '피클은 기록을 맡아 늘 함께한다');
  const { talk } = pure();
  const room = await f.api('/api/debate', { ...talk({ title: '봄 행사 날짜', goal: '평일 저녁과 토요일 오후 중 고릅니다', roles: ['duet', 'dots'], rounds: 2 }), request_id: 'round-2' });
  await ui.ctx.refresh();
  await ui.settle(() => ui.html().includes('의논 1건'));
  await ui.click('thing', 'room-' + room.id);
  assert.match(ui.html().split('class="of-card"')[1], /봄 행사 날짜.*?의논 중.*?아직 나온 의견이 없습니다.*?의논 보기/s, '의논 카드');
  // 듀엣이 의견을 내면 말풍선으로 보인다.
  const key = (await f.api('/api/key', { role: 'duet' })).key, duet = f.client('duet', '/bridge', 'ieum_debate', { Authorization: 'Bearer ' + key });
  const mine = await duet({ action: 'get', id: room.id });
  await duet({ action: 'speak', ...mine.speak_args, text: '**토요일 오후**가 좋습니다. 가족 단위가 오기 쉽습니다.' });
  await ui.ctx.reload();
  await ui.ctx.refresh();
  await ui.settle(() => ui.html().includes('of-chat'));
  assert.match(part(ui.html(), 'of-crew"'), new RegExp('data-value="thing" data-id="room-' + room.id + '"[^>]*>봄 행사 날짜'), '비서가 하는 의논도 눌러서 연다');
  assert.match(ui.html().split('class="of-card"')[1], /<ol class="of-chat"[^>]*><li class="of-l"><span class="avatar duet">.*?<p><b>듀엣<\/b>토요일 오후가 좋습니다\. 가족 단위가 오기 쉽습니다\.<\/p><\/li>/s);
});

test('작업실 화면 · 아직 안 온 비서가 있으면 모두 부르기 단추가 나오고, 누르면 첫 비서의 연결 화면으로 간다', async (t) => {
  const f = fixture(t);
  await f.api('/api/roleswitch', { action: 'set', role: 'muse', enabled: false });
  const ui = await screen(f), door = part(ui.html(), 'of-crew"');
  assert.match(door, /data-value="call"[^>]*>모두 부르기</, '여럿이면 모두 부르기');
  assert.match(door, /5명을 차례로 연결합니다/, '꺼 둔 뮤즈는 세지 않는다');
  assert.doesNotMatch(ui.html(), / style="/);
  await ui.click('call');
  assert.equal(ui.ctx.location.hash, '#connect-pickle', '첫 비서의 연결 화면을 연다');
  const kept = JSON.parse(ui.ctx.localStorage.getItem('ieum-call'));
  assert.deepEqual(kept.roles, ['pickle', 'duet', 'dots', 'gemini', 'grok'], '부를 비서를 차례대로 적어 둔다');
  assert.deepEqual(kept.skip, []);
});

test('첫 화면 · 협업실을 주소만으로 열면 작업실이 나오고, 업무함은 일감 메뉴로 간다', async (t) => {
  const f = fixture(t), ui = await screen(f, '');
  assert.equal(ui.ctx.now().mode, 'office');
  assert.deepEqual(ui.log.replaced, ['/room#office'], '주소에 자리 이름을 붙인다');
  const html = ui.html(), nav = html.slice(html.indexOf('<nav class="room-nav"'), html.indexOf('</nav>'));
  assert.deepEqual([...nav.matchAll(/data-action="(\w+)"/g)].map((m) => m[1]), ['office', 'jobs', 'results', 'content', 'operations']);
  await ui.ctx.click({ dataset: { action: 'jobs' } });
  assert.equal(ui.ctx.now().mode, 'jobs');
  assert.equal(ui.ctx.location.hash, '#jobs', '업무함에도 자리 이름이 있어 새로 고쳐도 업무함이다');
});

test('메뉴 · 다섯 갈래다. 일감 아래에는 업무함·긴 일·의논방, 지식 아래에는 결과물·지식 노트가 있고, 작업실과 게재에는 아랫줄이 없다', async (t) => {
  const f = fixture(t), ui = await screen(f, '#jobs');
  const head = (hash, to) => {
    ui.ctx.location.hash = hash;
    ui.ctx.switchBoard(to);
    const html = ui.html();
    assert.match(html, new RegExp('<div class="room" data-mode="' + to + '">'));
    return html.slice(html.indexOf('<header'), html.indexOf('</header>'));
  };
  const links = (h) => [...h.matchAll(/<a href="(#[^"]*)"( aria-current="page")?><svg[\s\S]*?<\/svg><span>([^<]+)<\/span><\/a>/g)].map((m) => m[1] + ' ' + m[3] + (m[2] ? ' *' : ''));
  const jobs = head('#jobs', 'jobs');
  assert.deepEqual(links(jobs), ['#jobs 업무함 *', '#course 긴 일', '#debate 의논방']);
  assert.match(jobs, /<nav class="ops-nav" aria-label="일감 메뉴">/);
  assert.equal([...jobs.matchAll(/aria-current="page"/g)].length, 1);
  assert.match(jobs, /class="nav active" data-action="jobs"[^>]*aria-current="true"/, '위 갈래는 갈래 표시만 한다');
  assert.deepEqual(links(head('#debate', 'debate')), ['#jobs 업무함', '#course 긴 일', '#debate 의논방 *']);
  assert.deepEqual(links(head('#course', 'course')), ['#jobs 업무함', '#course 긴 일 *', '#debate 의논방']);
  assert.deepEqual(links(head('#results', 'office')), ['#results 결과물 *', '#notes 지식 노트']);
  for (const [hash, to] of [['#notes', 'notes'], ['#compose', 'compose']]) assert.deepEqual(links(head(hash, to)), ['#results 결과물', '#notes 지식 노트 *'], hash);
  for (const [hash, action] of [['#office', 'office'], ['#content', 'content']]) {
    const h = head(hash, action);
    assert.doesNotMatch(h, /class="ops-nav"/, hash);
    assert.equal([...h.matchAll(/aria-current=/g)].length, 1, hash);
    assert.match(h, new RegExp('class="nav active" data-action="' + action + '"[^>]*aria-current="page"'), hash);
  }
  assert.equal(links(head('#operations', 'operations')).length, 6, '협업 운영에 있으면 여섯 화면이 아랫줄이다');
  // 화면을 옮길 때 시작한 읽기가 끝난 뒤에 마친다(시험이 끝나면 저장소가 닫힌다)
  await new Promise((r) => setTimeout(r, 300));
  await ui.idle();
});

test('작업실 화면 · 한마디로 맡기면 계획이 펼쳐지고, 시작하면 받은 일로 세고 그 일의 카드를 연다', async (t) => {
  const f = fixture(t), ui = await screen(f);
  const page = () => ui.html().split('class="of-page')[1];
  assert.ok(page().indexOf('<form id="ask">') < page().indexOf('class="of-crew'), '한마디 창이 맨 위에 있다');
  await ui.ask('sample', '3');
  assert.match(page(), /class="ask-plan"[^>]*>.*?일의 끝.*?aria-pressed="true">보고<.*?aria-pressed="true">바로 나누기<.*?data-value="start"/s, '보내기 전에 계획을 보여 준다');
  assert.equal((await f.api('/api/state')).jobs.length, 0, '시작을 누르기 전에는 아무것도 보내지 않는다');
  await ui.ask('start');
  await ui.settle(() => !/class="ask-plan"/.test(page()));
  const { jobs, plans } = await f.api('/api/state');
  assert.equal(jobs.length + plans.filter((p) => p.status === 'pending').length, 1, '한 건만 맡겨진다');
  const id = jobs.length ? 'job-' + jobs[0].id : 'plan-' + plans[0].id;
  if (!jobs.length) assert.match(page(), /받은 일 1건/, '아직 나누지 않은 일도 맨 위에서 센다');
  assert.doesNotMatch(page(), /class="ask-plan"/, '맡긴 뒤에는 계획 카드를 접는다');
  await ui.click('thing', id);
  const card = page().split('class="of-card"')[1].split('</aside>')[0];
  assert.match(card, /토요일 강연 안내문 써 줘/);
  assert.match(card, new RegExp('<li aria-current="step">' + (jobs.length ? '진행 중' : '받음') + '</li>'), '어디까지 왔는지 알린다');
  // 상태 말은 업무함과 같은 한 벌이다: 받음 → 진행 중 → 확인 필요 → 완료
  assert.deepEqual([...card.matchAll(/<li(?: aria-current="step")?>([^<]+)<\/li>/g)].map((m) => m[1]), ['받음', '진행 중', '확인 필요', '완료']);
  if (jobs.length) assert.match(card, />업무 열기<\/button>/, '한 건은 업무라고 부른다');
  assert.match(card, new RegExp('data-value="' + (jobs.length ? 'open' : 'jobs') + '"'));
  await ui.click('thing', id);
  assert.doesNotMatch(page(), /class="of-card"/, '다시 누르면 닫힌다');
  assert.doesNotMatch(page(), / style="/, '꾸밈은 CSS로만 한다');
});

test('결과물 선반 · 끝난 업무와 끝난 의논 가운데 아직 넘기지도 지우지도 않은 것만 새 것부터 놓는다', () => {
  const { shelf, marks } = pureResults();
  const jobs = [
    { id: 1, title: '안내문', results: { duet: '초안', dots: '검토' }, final: '## 결론\n**토요일 2시** 강연 안내문입니다.\n\n- 장소: 시청\n분야: 행사\n꼬리표: 강연', lifecycle: 'closed', created_at: 100, result_files: { duet: 11, final: 24 } },
    { id: 2, title: '콘텐츠 · 봄 축제', results: { muse: '글' }, final: '올릴 글', lifecycle: 'awaiting_review', created_at: 200 },
    { id: 3, title: '지식 노트 · 지원사업', results: { dots: '조사' }, final: '정리', lifecycle: 'closed', created_at: 300 },
    { id: 4, title: '하는 중', results: { duet: '' }, final: null, created_at: 400 },
    { id: 5, title: '연결 시험', results: {}, final: '시험', delivery_test: true, created_at: 500 },
    { id: 6, title: '이미 넘긴 일', results: {}, final: '넘김', created_at: 600 },
    { id: 7, title: '지운 일', results: {}, final: '지움', created_at: 700 },
    { id: 8, title: '고쳐 달라고 한 옛 보고', results: { duet: '초안' }, final: '옛 보고', lifecycle: 'followup', followup_id: 10, created_at: 800 },
    { id: 9, title: '지식 노트 · 저절로 들어가는 글', brief: { request: '지식 노트 규칙 (ieum_knowledge)\n- 담당 비서: 글 하나' }, results: { dots: '조사' }, final: '정리', lifecycle: 'closed', created_at: 900 },
  ];
  const rooms = [
    { id: 3, title: '봄 행사 날짜', status: 'final', participants: ['pickle', 'duet', 'dots'], updated: 250, result: '**토요일 오후 2시**에 엽니다' },
    { id: 4, title: '아직 의논 중', status: 'open', participants: ['pickle', 'duet'], updated: 950 },
    { id: 5, title: '이미 넘긴 의논', status: 'final', participants: ['pickle', 'muse'], updated: 960 },
    { id: 6, title: '지운 의논', status: 'final', participants: ['pickle', 'muse'], updated: 970 },
  ];
  const notes = [{ id: 9, source: 'job', ref: '6', title: '이미 넘긴 일' }, { id: 10, source: 'vault', ref: '메모/1.md', title: '1' }, { id: 11, source: 'debate', ref: '5', title: '이미 넘긴 의논' }], gone = [{ job: 7, title: '지운 일' }, { room: 6, title: '지운 의논' }];
  const seen = marks(notes, gone);
  assert.deepEqual(plain(seen), { kept: ['job-6', 'room-5'], gone: ['job-7', 'room-6'] }, '서버가 state.shelf로 주는 것과 같은 모양');
  const rows = shelf(jobs, rooms, seen);
  assert.deepEqual(rows.map((r) => r.k), [3, 'room-3', 2, 1], '끝났고, 넘기지도 지우지도 않은 것만. 수정 요청으로 밀려난 옛 보고와 저절로 들어가는 지식 노트는 놓지 않는다');
  assert.deepEqual(rows.map((r) => [r.kind, r.title]), [['지식 노트', '지원사업'], ['의논', '봄 행사 날짜'], ['콘텐츠', '봄 축제'], ['업무', '안내문']]);
  assert.equal(rows[3].text, '토요일 2시 강연 안내문입니다. - 장소: 시청', '보고의 앞부분을 제목 줄과 꼬리 줄 없이 한 줄로');
  assert.deepEqual(JSON.parse(JSON.stringify(rows[3].files)), [{ id: 24, label: '최종 파일' }, { id: 11, label: '듀엣 파일' }], '최종 파일이 먼저');
  assert.deepEqual([rows[1].text, plain(rows[1].who), rows[1].wait, rows[1].n], ['토요일 오후 2시에 엽니다', ['duet', 'dots'], false, 3], '의논은 결론 한 줄과 기록을 맡은 피클을 뺀 참여자');
  assert.deepEqual(rows.map((r) => r.wait), [false, false, true, false], '아직 완료를 확정하지 않은 보고만 확인 전이다');
  assert.deepEqual(shelf(jobs, rooms, seen, '닷츠').map((r) => r.k), [3, 'room-3', 1], '비서 이름으로 찾는다');
  assert.deepEqual(shelf(jobs, rooms, seen, '강연  시청').map((r) => r.k), [1], '띄어 쓴 말이 모두 든 것만');
  assert.deepEqual(shelf(jobs, rooms, seen, '#2').map((r) => r.k), [2]);
  assert.deepEqual(shelf(jobs, rooms, { kept: [], gone: [] }).map((r) => r.k), ['room-6', 'room-5', 7, 6, 3, 'room-3', 2, 1], '넘긴 것도 지운 것도 없으면 끝난 일과 끝난 의논이 모두 놓인다');
  assert.deepEqual(shelf(jobs, null, null).map((r) => r.k), [7, 6, 3, 2, 1], '의논 목록과 표시를 아직 못 읽었어도 그린다');
});

test('지식 창고 목록 · 넘긴 업무와 옵시디언에서 읽어 온 글을 가르고, 쓰임과 켜짐을 알린다', () => {
  const { store } = pureResults();
  const notes = [
    { id: 3, source: 'job', ref: '7', title: '지식 노트 · 지원사업', from: '업무 #7', used: 2, off: false, at: 50 },
    { id: 4, source: 'vault', ref: '메모/행사.md', title: '행사 장소', from: '메모/행사.md', used: 0, off: true, at: 40 },
    { id: 5, source: 'debate', ref: '3', title: '봄 행사 날짜', from: '의논 #3', used: 0, off: false, at: 30 },
  ];
  assert.deepEqual(JSON.parse(JSON.stringify(store(notes))), [
    { id: 3, job: 7, kind: '지식 노트', title: '지원사업', from: '업무 #7', used: 2, off: false, at: 50 },
    { id: 4, job: null, kind: '옵시디언', title: '행사 장소', from: '메모/행사.md', used: 0, off: true, at: 40 },
    { id: 5, job: null, room: 3, kind: '의논', title: '봄 행사 날짜', from: '의논 #3', used: 0, off: false, at: 30 },
  ]);
  assert.deepEqual(store(notes, '의논 #3').map((r) => r.id), [5]);
  assert.deepEqual(store(notes, '행사 장소').map((r) => r.id), [4]);
  assert.deepEqual(store(notes, '#7').map((r) => r.id), [3]);
});

test('대화 · 지시서가 있으면 내가 한 말과 나눠, 쓴 비서의 말로 보인다', () => {
  const { talk } = pureResults(), out = JSON.parse(JSON.stringify(talk({ source: '안내문 써 줘\n\n[작업 지시서 · 닷츠 씀]\n[목적]\n주민이 읽는다', results: { duet: '초안' } })));
  assert.deepEqual(out.slice(0, 2), [{ who: 'owner', kind: '부탁', text: '안내문 써 줘' }, { who: 'dots', kind: '작업 지시서', text: '[목적]\n주민이 읽는다' }]);
});
test('대화 · 한 업무에서 오간 말을 부탁, 나눠 맡김, 비서의 결과, 최종 보고 차례로 놓는다', () => {
  const { talk } = pureResults();
  const job = { source: '안내문 써 줘', brief: { assignments: [{ role: 'duet', task: '초안 쓰기' }, { role: 'dots', task: '' }, { role: 'muse', task: '빠진 사람' }] },
    results: { duet: '초안입니다', dots: '' }, final: '보고합니다' };
  assert.deepEqual(JSON.parse(JSON.stringify(talk(job))), [
    { who: 'owner', kind: '부탁', text: '안내문 써 줘' },
    { who: 'main', kind: '나눠 맡김', tasks: [{ role: 'duet', task: '초안 쓰기' }] },
    { who: 'duet', kind: '결과', text: '초안입니다' },
    { who: 'main', kind: '최종 보고', text: '보고합니다' },
  ], '맡은 일이 없는 비서와 아직 안 낸 결과는 빼고 놓는다');
  assert.equal(talk({ results: {}, final: null }).length, 0);
});

test('결과물 화면 · 선반에서 확인하고 넘기거나 지우며, 지식 창고에서 넘긴 글을 보고 지운다', async (t) => {
  const f = fixture(t);
  const one = await f.api('/api/jobs', { title: '토요일 강연 안내문', source: '안내문을 써 주세요', roles: ['duet'], request_id: 'res-1' });
  await f.api('/api/result', { id: one.id, role: 'duet', text: '초안입니다' });
  await f.api('/api/final', { id: one.id, text: '**시청 강당**에서 토요일 2시에 엽니다' });
  const two = await f.api('/api/jobs', { title: '예산 점검', source: '예산을 봐 주세요', roles: ['dots'], request_id: 'res-2' });
  await f.api('/api/result', { id: two.id, role: 'dots', text: '점검함' });
  await f.api('/api/final', { id: two.id, text: '남은 예산은 120만 원입니다' });
  await f.api('/api/jobs', { title: '아직 하는 일', source: '조사', roles: ['duet'], request_id: 'res-3' });
  const ui = await screen(f, '#results');
  const page = () => ui.html().split('class="of-page')[1];
  const titles = (html) => [...html.matchAll(/<h3>([^<]+)<\/h3>/g)].map((m) => m[1]);
  const know = () => f.api('/api/knowledge', { action: 'list' });
  await ui.settle(() => /넘길지 정할|<h3>/.test(page()) && !/불러오는 중/.test(page()));
  assert.equal(ui.ctx.now().mode, 'office');
  assert.match(ui.html(), /class="nav active" data-action="results"[^>]*aria-current="true"/);
  assert.match(page(), /<h1[^>]*>결과물<\/h1>/);
  assert.doesNotMatch(page(), /class="of-crew"/, '결과물 화면에는 작업실 판을 그리지 않는다');
  assert.match(page(), /aria-pressed="true">결과물 선반 <small>2<\/small>.*?aria-pressed="false">지식 창고 <small>0<\/small>/s);
  assert.deepEqual(titles(page()), ['예산 점검', '토요일 강연 안내문'], '끝난 일만 새 것부터');
  assert.match(page(), /<p class="rs-text">시청 강당에서 토요일 2시에 엽니다<\/p>/, '보고의 앞부분이 보인다');
  for (const value of ['view', 'keep', 'drop']) assert.match(page(), new RegExp('data-value="' + value + '" data-id="' + one.id + '"'), value);
  assert.match(page(), /data-value="keep-all"/, '한꺼번에 넘길 수 있다');
  assert.doesNotMatch(page(), / style="/, '꾸밈은 CSS로만 한다');
  ui.ctx.seek('강당');
  assert.deepEqual(titles(ui.html('#rs-body')), ['토요일 강연 안내문'], '찾는 말을 적으면 목록만 바뀐다');
  ui.ctx.seek('없는 말');
  assert.match(ui.html('#rs-body'), /찾는 결과물이 없습니다/);
  ui.ctx.seek('');

  // 확인: 비서들의 대화와 옵시디언 글
  await ui.res('view', one.id);
  assert.match(page(), /비서들의 대화.*?<b>나<\/b><small>부탁<\/small>.*?안내문을 써 주세요.*?<b>듀엣<\/b><small>결과<\/small>.*?초안입니다.*?<small>최종 보고<\/small>.*?시청 강당/s, '오간 말이 차례대로');
  assert.match(page(), /최종 결과물 <small>옵시디언 글\(md\)<\/small>.*?<p class="rs-path">[^<]*\.md<\/p><pre class="kn-text" id="rs-md-text">---/s, '옵시디언 글 모양으로 보인다');
  assert.match(page(), /data-vault="file" data-id="/, 'md 파일로 받을 수 있다');
  assert.doesNotMatch(page(), /id="rs-find"/, '하나를 볼 때는 찾기 칸을 접는다');
  assert.doesNotMatch(page(), / style="/);
  await ui.res('back');

  // 넘기기
  await ui.res('keep', one.id);
  await ui.settle(() => /지식 창고 <small>1</.test(page()));
  assert.deepEqual(titles(page()), ['예산 점검'], '넘긴 것은 선반에서 빠진다');
  assert.deepEqual((await know()).notes.map((n) => n.ref), [String(one.id)]);

  // 넘기지 않고 지우기, 되돌리기
  await ui.res('drop', two.id);
  assert.match(ui.html('#modal'), /결과물 지우기.*?예산 점검.*?업무 기록은 일감의 업무함에 남고.*?data-value="drop-yes" data-id="/s, '지우기 전에 무엇이 남는지 알린다');
  assert.equal((await know()).gone.length, 0, '묻는 동안에는 지우지 않는다');
  await ui.res('drop-yes', two.id);
  await ui.settle(() => /지운 결과물 1건/.test(page()));
  assert.match(page(), /넘길지 정할 결과물이 없습니다/);
  assert.deepEqual((await know()).gone.map((g) => g.job), [two.id]);
  await ui.res('restore', two.id);
  await ui.settle(() => titles(page()).length === 1);
  assert.deepEqual(titles(page()), ['예산 점검'], '되돌리면 선반에 다시 놓인다');

  // 지식 창고: 연결, 넘어간 글, 지우기
  await ui.res('tab', 'store');
  assert.match(page(), /aria-label="옵시디언 연결"/);
  assert.match(page(), /글 1건/);
  assert.deepEqual(titles(page()), ['토요일 강연 안내문']);
  const note = (await know()).notes[0];
  assert.match(page(), new RegExp('data-res-use="' + note.id + '" checked>비서가 참고'));
  await ui.res('remove', note.id);
  assert.match(ui.html('#modal'), /지식 창고에서 지우기.*?토요일 강연 안내문.*?옵시디언에 이미 넣은 글은 그대로/s);
  await ui.res('remove-yes', note.id);
  await ui.settle(() => /아직 넘긴 글이 없습니다/.test(page()));
  assert.deepEqual((await know()).notes, []);

  // 정리: 여러 건을 골라 한꺼번에
  await ui.res('tab', 'shelf');
  await ui.res('pick-all');
  assert.match(page(), /<b>고른 1건<\/b>.*?data-value="keep-picked".*?data-value="drop-picked"/s);
  await ui.res('keep-picked');
  await ui.settle(() => /지식 창고 <small>1</.test(page()));
  assert.deepEqual((await know()).notes.map((n) => n.ref), [String(two.id)]);
  assert.match(page(), /넘길지 정할 결과물이 없습니다/);

  await ui.click('close');
  assert.equal(ui.ctx.location.hash, '#office');
  assert.match(ui.html(), /class="of-crew"/, '돌아가면 작업실 판이 다시 보인다');
  assert.match(ui.html(), /class="nav active" data-action="office"[^>]*aria-current="page"/);
  await new Promise((r) => setTimeout(r, 300));
});

// ── 한 흐름으로: 맡기기 → 완료 확정 → 넘기기 → 옵시디언 ──
test('한 흐름 · 메뉴, 지금 할 일, 결과물 탭이 아직 선반에 있는 건수를 똑같이 센다', async (t) => {
  const f = fixture(t);
  const kept = await finalJob(f, '넘긴 일'), dropped = await finalJob(f, '지운 일'), left = await finalJob(f, '선반에 남은 일'), old = await finalJob(f, '고쳐 달라고 한 옛 보고');
  await f.api('/api/review', { id: old.id, action: 'followup', roles: ['duet'], feedback: '시각을 고쳐 주세요' });
  const talk = finalTalk(f.sql, '봄 행사 날짜'), keptTalk = finalTalk(f.sql, '넘긴 의논');
  await f.api('/api/knowledge', { action: 'keep', jobs: [kept.id], rooms: [keptTalk] });
  await f.api('/api/knowledge', { action: 'drop', job: dropped.id });
  const ui = await screen(f);
  await ui.settle(() => /넘길 결과물 2건/.test(ui.html()));
  const html = ui.html();
  assert.match(html, /data-action="results"[^>]*>(?:(?!<\/button>).)*지식<span class="nav-count" aria-label="넘길 결과물 2건">2<\/span>/s, '끝난 일 여섯 건 가운데 넘기지도 지우지도 않은 업무 하나와 의논 하나');
  const todo = html.split('class="todo-band"')[1]?.split('</section>')[0] || '';
  assert.match(todo, /<b>넘길 결과물 2건<\/b>.*?href="#results"/s, '지금 할 일에도 같은 수');
  assert.doesNotMatch(html, / style="/);
  await ui.click('thing', 'done');
  await ui.settle(() => /rs-page/.test(ui.html()) && !/불러오는 중/.test(ui.html()));
  const page = ui.html().split('class="of-page')[1];
  assert.match(page, /aria-pressed="true">결과물 선반 <small>2<\/small>.*?aria-pressed="false">지식 창고 <small>2<\/small>/s);
  assert.deepEqual([...page.matchAll(/<h3>([^<]+)<\/h3>/g)].map((m) => m[1]).sort(), ['봄 행사 날짜', '선반에 남은 일']);
  assert.match(page, /지운 결과물 1건/);
  // 넘기면 세 곳이 함께 줄어든다
  await ui.res('keep', left.id);
  await ui.settle(() => /결과물 선반 <small>1</.test(ui.html()));
  assert.match(ui.html(), /class="nav-count" aria-label="넘길 결과물 1건">1</);
  await ui.res('keep', 'room-' + talk);
  await ui.settle(() => /결과물 선반 <small>0</.test(ui.html()));
  assert.doesNotMatch(ui.html(), /nav-count/, '넘길 것이 없으면 수를 붙이지 않는다');
  await ui.click('close');
  assert.match(ui.html(), /class="of-crew"/, '닫으면 작업실로 돌아온다');
  assert.doesNotMatch(ui.html(), /넘길 결과물 \d+건/);
  await new Promise((r) => setTimeout(r, 300));
});

test('결과물 선반 · 확인 전인 보고는 표시하고, 끝난 의논의 결론을 보고 넘기며, 넘긴 뒤에는 옵시디언에 넣을 단추를 그 자리에 보인다', async (t) => {
  const f = fixture(t);
  const sure = await finalJob(f, '확정한 일', '남은 예산은 120만 원입니다'), wait = await finalJob(f, '아직 확인하지 않은 일');
  await f.api('/api/review', { id: sure.id, action: 'confirm' });
  const talk = finalTalk(f.sql, '봄 행사 날짜'), other = finalTalk(f.sql, '필요 없는 의논');
  const ui = await screen(f, '#results');
  const page = () => ui.html().split('class="of-page')[1];
  const row = (title) => page().split('<li class="rs-row">').find((x) => x.includes('<h3>' + title + '</h3>')) || '';
  const know = () => f.api('/api/knowledge', { action: 'list' });
  await ui.settle(() => /<h3>봄 행사 날짜/.test(page()) && !/불러오는 중/.test(page()));
  assert.match(row('아직 확인하지 않은 일'), /<span class="state is-wait">확인 전<\/span>/);
  assert.match(row('아직 확인하지 않은 일'), /data-value="open" data-id="\d+">고칠 곳 말하기/, '고쳐 달라고 하려면 업무함으로 바로 간다');
  assert.doesNotMatch(row('확정한 일'), /확인 전|고칠 곳 말하기/);
  assert.match(row('봄 행사 날짜'), /<span class="of-kind">의논<\/span>.*?<p class="rs-text">토요일 오후 2시에 열고, 먼저 대관을 확인합니다\.<\/p>/s, '의논은 결론 한 줄을 보인다');
  for (const value of ['view', 'keep', 'drop']) assert.match(row('봄 행사 날짜'), new RegExp('data-value="' + value + '" data-id="room-' + talk + '"'), value);
  // 넘긴 뒤: 폴더를 연결할 수 없는 기기에서는 그 글을 옵시디언으로 보내는 단추가 함께 나온다
  await ui.res('keep', sure.id);
  await ui.settle(() => /class="rs-said"/.test(page()));
  assert.match(page(), new RegExp('class="rs-said" role="status"><p><b>지식 창고로 1건을 넘겼습니다\\.</b> 옵시디언에는 아직 넣지 않았습니다.*?data-vault="send" data-id="' + sure.id + '"', 's'));
  assert.equal(ui.log.toasts.at(-1), '지식 창고로 1건을 넘겼습니다. 옵시디언에는 아직 넣지 않았습니다.');
  await ui.res('said-close');
  assert.doesNotMatch(page(), /rs-said/);
  // 의논의 결론 보기
  await ui.res('view', 'room-' + talk);
  await ui.settle(() => /추천안과 다음 조치/.test(page()));
  assert.match(page(), /의논의 결론.*?<h4>추천안과 다음 조치<\/h4>.*?토요일 오후 2시.*?<h4>토론 요약<\/h4>.*?평일 저녁과 토요일 오후를 견줬습니다/s);
  assert.match(page(), new RegExp('data-value="keep" data-id="room-' + talk + '".*?data-value="room" data-id="' + talk + '"', 's'), '넘기거나 의논을 열 수 있다');
  assert.doesNotMatch(page(), / style="/);
  await ui.res('keep', 'room-' + talk);
  await ui.settle(() => /지식 창고에 있음/.test(page()));
  assert.deepEqual((await know()).notes.map((n) => [n.source, n.ref]).sort(), [['debate', String(talk)], ['job', String(sure.id)]]);
  assert.match(page(), /class="rs-said".*?data-vault="talk-send"/s, '의논의 결론도 옵시디언으로 보낼 수 있다');
  await ui.res('back');
  // 의논을 넘기지 않고 지우고 되돌린다
  await ui.res('drop', 'room-' + other);
  assert.match(ui.html('#modal'), /결과물 지우기.*?필요 없는 의논.*?의논 기록은 의논방에 남고.*?data-value="drop-yes" data-id="room-/s);
  await ui.res('drop-yes', 'room-' + other);
  await ui.settle(() => /지운 결과물 1건/.test(page()));
  assert.deepEqual((await know()).gone.map((g) => g.room), [other]);
  await ui.res('restore', 'room-' + other);
  await ui.settle(() => /<h3>필요 없는 의논/.test(page()));
  // 지식 창고에는 의논이라고 적혀 나온다
  await ui.res('tab', 'store');
  assert.match(page(), /<span class="of-kind">의논<\/span><small>의논 #\d+[^<]*<\/small><\/p><h3>봄 행사 날짜<\/h3>/);
  await new Promise((r) => setTimeout(r, 300));
});

test('완료 확정 · 창에 지식 창고로 넘기기가 켜져 있어 한 번에 끝나고, 끈 업무는 완료한 화면에서 바로 넘긴다', async (t) => {
  const f = fixture(t);
  const one = await finalJob(f, '토요일 강연 안내문'), two = await finalJob(f, '예산 점검');
  const ui = await screen(f, '#jobs');
  const know = () => f.api('/api/knowledge', { action: 'list' });
  const next = () => ui.html('#detail').split('class="band jb-next')[1]?.split('</section>')[0] || ui.html('#detail');
  ui.ctx.look(one.id);
  await ui.ctx.click({ dataset: { action: 'reportreview', value: 'confirm', id: String(one.id) } });
  assert.match(ui.html('#modal'), /<label class="choice"><input type="checkbox" name="keep" value="yes" checked>지식 창고로 넘기기<\/label>/, '기본으로 켜져 있다');
  assert.match(ui.html('#modal'), /끄면 결과물 선반에 남습니다/);
  await ui.submit({ id: 'review', dataset: { id: String(one.id), operation: 'confirm' }, fields: { keep: 'yes' } });
  await ui.settle(() => /완료한 업무입니다/.test(ui.html('#detail')));
  assert.deepEqual((await know()).notes.map((n) => n.ref), [String(one.id)], '완료 확정과 넘기기가 한 번에 된다');
  assert.equal(ui.log.toasts.at(-1), '업무 완료를 확정하고 지식 창고로 넘겼습니다.');
  assert.match(next(), /완료한 업무입니다.*?<span class="state is-ok">지식 창고로 넘김<\/span>.*?data-action="results-op" data-value="goto" data-id="/s, '어디에 있는지와 바로 가는 단추');
  // 넘기기를 끄고 확정하면 결과물 선반에 남고, 그 자리에서 넘길 수 있다
  ui.ctx.look(two.id);
  await ui.ctx.click({ dataset: { action: 'reportreview', value: 'confirm', id: String(two.id) } });
  await ui.submit({ id: 'review', dataset: { id: String(two.id), operation: 'confirm' }, fields: {} });
  await ui.settle(() => /결과물 선반에 있음/.test(ui.html('#detail')));
  assert.equal(ui.log.toasts.at(-1), '업무 완료를 확정했습니다. 결과물 선반에 놓였습니다.');
  assert.match(next(), new RegExp('<span class="state is-wait">결과물 선반에 있음</span>.*?data-action="results-op" data-value="keep" data-id="' + two.id + '"[^>]*>지식 창고로 넘기기', 's'));
  assert.equal((await know()).notes.length, 1);
  await ui.res('keep', two.id);
  await ui.settle(() => /지식 창고로 넘김/.test(next()));
  assert.equal((await know()).notes.length, 2);
  assert.doesNotMatch(ui.html('#detail'), / style="/);
  // 바로 가기: 결과물 화면에서 그 글이 열린다
  await ui.res('goto', two.id);
  await ui.settle(() => /rs-detail/.test(ui.html()));
  assert.equal(ui.ctx.location.hash, '#results');
  assert.match(ui.html(), /<span class="state is-ok">지식 창고에 있음<\/span>.*?<h2>예산 점검<\/h2>/s);
  await new Promise((r) => setTimeout(r, 300));
});

test('작업실 화면 · 휴대폰 알림이 멈춰 있으면 한 줄로 알리고 ‘다시 켜기’ 단추 하나를 보인다', async (t) => {
  const line = runInNewContext(readFileSync('ui/push.js', 'utf8') + ';pushStoppedLine', {});
  assert.equal(line(0), '');
  assert.equal(line(undefined), '');
  assert.match(line(1), /휴대폰 알림이 꺼져 있습니다/);
  assert.equal(line(1).split('<button').length - 1, 1, '단추는 하나');
  assert.match(line(1), /<button type="button"[^>]*data-push="resume"[^>]*>다시 켜기<\/button>/);
  assert.match(line(2), /2대/);
  assert.doesNotMatch(line(2), / style="/);
  // 작업실: 멈춘 기기가 없으면 보이지 않고, 있으면 작업 현황 판 위에 보인다
  const f = fixture(t);
  await f.api('/api/push', { action: 'key' });
  await f.api('/api/push', { action: 'subscribe', endpoint: 'https://fcm.googleapis.com/fcm/send/phone-000000000001', roles: ['grok'] });
  const calm = await screen(f);
  await calm.settle(() => /오늘 0건/.test(calm.html()));
  assert.doesNotMatch(calm.html(), /휴대폰 알림이 꺼져 있습니다/);
  f.sql.prepare('UPDATE ieum_push_sub SET fails=5').run();
  const ui = await screen(f);
  await ui.settle(() => /휴대폰 알림이 꺼져 있습니다/.test(ui.html()));
  assert.match(ui.html(), /휴대폰 알림이 꺼져 있습니다[\s\S]*data-push="resume"[\s\S]*class="of-crew"/);
  assert.doesNotMatch(ui.html(), / style="/);
  // ‘다시 켜기’ 한 번: 알림 회사가 아직 거절하면 줄을 그대로 두고 남은 기기를 알린다. 받아 주면 줄이 사라진다.
  const real = globalThis.fetch;
  let answer = 403;
  globalThis.fetch = async (url, init) => (String(url).startsWith('https://fcm.googleapis.com/') ? new Response(null, { status: answer }) : real(url, init));
  t.after(() => { globalThis.fetch = real; });
  const notice = () => ui.ctx.document.querySelector('#notice').textContent;
  await ui.ctx.pushResume();
  assert.match(notice(), /아직 알림이 꺼진 기기가 1대 있습니다/);
  assert.match(ui.html(), /휴대폰 알림이 꺼져 있습니다/);
  answer = 201;
  await ui.ctx.pushResume();
  assert.equal(notice(), '휴대폰 알림을 다시 켰습니다.');
  assert.doesNotMatch(ui.html(), /휴대폰 알림이 꺼져 있습니다/);
  assert.equal(f.sql.prepare('SELECT fails FROM ieum_push_sub').get().fails, 0);
});

test('작업실 화면 · 좁은 화면에서 ‘바로 가기’가 두 줄이 되어도 아래 판과 겹치지 않는다', () => {
  // 맨 위 메뉴용 규칙(nav { height: 42px }, 740 이하)이 ‘바로 가기’ 줄에도 걸리므로 높이를 스스로 정하게 한다
  const rule = readFileSync('ui/office.css', 'utf8').match(/^\.of-quick \{[^}]*\}/m)?.[0] || '';
  assert.match(rule, /flex-wrap: wrap/);
  assert.match(rule, /height: auto/);
  assert.match(rule, /margin: 20px 0/, '위의 ‘지금 할 일’과 아래 판에서 떨어진다');
});

test('활동 기록 · 저장소 사용량과 5분 점검을 한 줄로 알린다', () => {
  const now = 1798770000, { line } = pure();
  assert.equal(line({ percent: 12, resets: '오전 9시(한국 시각)', beat: { at: now - 180 } }, now), '오늘 저장소 12% 사용 · 오전 9시(한국 시각)에 새로 시작 · 마지막 5분 점검 3분 전');
  assert.equal(line({ percent: null, beat: { at: now - 30 } }, now), '마지막 5분 점검 방금', '한도가 없는 설치본은 점검만');
  assert.equal(line(null, now), '');
});

test('작업실 · ‘이음이 챙긴 일’은 위의 ‘지금 할 일’ 상자와 떨어져 놓인다', () => {
  // 업무함에서는 .board-top이 묶음 사이를 띄우지만 작업실에는 그 그릇이 없어, 작업실 쪽에 따로 적어야 한다.
  const css = readFileSync('ui/office.css', 'utf8');
  const top = Number(/\.of-page > \.managed-band \{ margin: (\d+)px 0/.exec(css)?.[1] || 0);
  assert.ok(top >= 20, `위 간격 ${top}px`);
});

test('메뉴 · 어느 화면에서나 ‘맡기기’를 누르면 작업실의 한마디 창으로 간다', async (t) => {
  const ui = await screen(fixture(t), '#jobs');
  assert.match(ui.html(), /class="room-ask[^"]*" data-action="ask-open"/);
  await ui.ctx.click({ dataset: { action: 'ask-open' } });
  assert.match(ui.html(), /id="ask-text"/);
});

test('작업실 · 아직 오지 않은 비서는 현황 판 아래에 한 줄로 모으고, 누른 비서의 카드는 그 줄 바로 아래에 펼친다', async (t) => {
  const f = fixture(t);
  await f.api('/role-api/state', undefined, await f.browser('duet'));
  const ui = await screen(f), [inside, away] = part(ui.html(), 'of-crew"').split('class="of-crew-away"');
  assert.match(inside, /data-crew="duet"/);
  assert.doesNotMatch(inside, /data-crew="grok"/);
  assert.match(away, /data-crew="grok"/);
  for (const k of ['duet', 'grok']) {
    await ui.click('pick', k);
    const crew = part(ui.html(), 'of-crew"');
    assert.match(crew.split('data-crew="' + k + '"')[1], /^(?:(?!data-crew=)[\s\S])*?<\/li><li class="of-side"><aside class="of-card"/, k);
    assert.equal(crew.split('class="of-card"').length, 2, '카드는 하나만 연다');
  }
});

test('업무함 · 긴 일의 회차는 비서에게 보낸 지시문 대신 몇 회차에 무엇을 하는지 적는다', () => {
  const js = readFileSync('ui/app.js', 'utf8'), from = js.indexOf('// 콘텐츠 업무는 비서용 고정'), to = js.indexOf('\n}\n', js.indexOf('function askLine')) + 3;
  const askLine = new Function('h', readFileSync('shared/brief.js', 'utf8') + js.slice(from, to) + ';return askLine')((s) => s);
  const source = '[긴 일] 사업 안내서 · 3회차(모두 8회)\n[목표] 안내서\n[지킬 것] 다시 쓰지 않습니다.\n[이번에 할 일] 제출 서류 목록 만들기';
  assert.equal(askLine('', source), '긴 일 8회 가운데 3회차 · 제출 서류 목록 만들기');
  assert.equal(askLine('', '[긴 일] 안내서 · 8회차(모두 8회) · 마지막 회차\n[목표] 안내서'), '긴 일 8회 가운데 8회차');
  assert.equal(askLine('', '안내문 써 줘'), '안내문 써 줘');
  assert.equal(askLine('', '안내문 써 줘\n\n[작업 지시서 · 듀엣 씀]\n[목적]\n주민이 읽는다'), '안내문 써 줘', '지시서는 한 줄에 섞지 않는다');
});

// ── 메뉴 사이를 잇는 길(1.58.0) ──
test('작업실 · 끝내지 않고 닫은 일은 누구의 할 일로도 보이지 않는다', () => {
  const { view } = pure(), on = { agents: agents(['pickle', 'duet', 'dots']), role_off: [] };
  const job = (lifecycle) => ({ id: 11, title: '12월 27일 글', results: { duet: '끝', dots: '끝' }, final: null, lifecycle, flow: { active: 'pickle', sequence: ['duet', 'dots', 'pickle'] } });
  assert.equal(seat(view({ ...on, jobs: [job('active')] }, [], probe), 'pickle').mood, 'work');
  assert.equal(seat(view({ ...on, jobs: [job('closed')] }, [], probe), 'pickle').mood, 'idle');
  const open = { ...job('closed'), results: { duet: null }, flow: null };
  assert.equal(seat(view({ ...on, jobs: [open] }, [], probe), 'duet').mood, 'idle', '비서가 내지 않은 채 닫은 일도 마찬가지다');
});

test('게재할 글 · 승인을 기다리는 동안은 게재에만 있고, 업무함의 확인할 일과 결과물 선반에는 놓지 않는다', () => {
  const job = { id: 16, title: '콘텐츠 · 1. 1. 게시', results: { muse: '끝' }, final: '보고', lifecycle: 'awaiting_review' };
  const got = plain(pure().flow({ jobs: [job], posting: { 16: 'review' } }, []));
  assert.deepEqual([got.check.length, got.doing.map((x) => x.note)], [0, ['게재에서 승인 기다림']]);
  assert.deepEqual(plain(pure().flow({ jobs: [job], posting: { 16: 'scheduled' } }, [])).doing.map((x) => x.note), ['올릴 때를 기다림']);
  const { shelf } = pureResults(), none = { kept: [], gone: [] };
  assert.equal(shelf([job], [], none, '', { 16: 'review' }).length, 0);
  assert.equal(shelf([job], [], none, '', {}).length, 1, '올렸거나 버린 글은 선반에 놓인다');
});

test('넘기기 · 선반에서 넘기거나 지우면 완료 확정까지 한 번에 끝난다', async (t) => {
  const f = fixture(t), one = await finalJob(f, '강연 안내문'), two = await finalJob(f, '필요 없는 글'), three = await finalJob(f, '고쳐 달라고 한 글');
  await f.api('/api/review', { id: three.id, action: 'followup', roles: ['duet'], feedback: '짧게' });
  const life = (id) => f.sql.prepare('SELECT closed_at FROM ieum_job WHERE id=?').get(id).closed_at;
  const ui = await screen(f, '#results'), page = () => ui.html().split('class="of-page')[1];
  await ui.settle(() => /<h3>강연 안내문/.test(page()));
  assert.match(page(), /넘기거나 지우면 완료 확정도 함께 됩니다/);
  await ui.res('keep', one.id);
  await ui.settle(() => /class="rs-said"/.test(page()));
  assert.ok(life(one.id), '넘긴 업무는 완료로 정리된다');
  assert.match(page(), /지식 창고로 1건을 넘겼습니다\.<\/b> 업무도 완료로 정리했습니다/);
  assert.equal(ui.ctx.now().life(one.id), 'closed', '다시 읽지 않아도 업무함이 완료로 보인다');
  await ui.res('drop-yes', two.id);
  await ui.settle(() => !/<h3>필요 없는 글/.test(page()));
  assert.ok(life(two.id), '지운 업무도 확인할 일로 남지 않는다');
  const got = await f.api('/api/knowledge', { action: 'keep', jobs: [three.id] });
  assert.deepEqual([got.closed ?? [], life(three.id)], [[], null], '새 업무로 이어진 보고는 완료로 바꾸지 않는다');
  await new Promise((r) => setTimeout(r, 300));
});

test('이어서 맡기기 · 결과물과 의논, 지식 창고의 글에서 다음 일로 바로 간다', async (t) => {
  const f = fixture(t), one = await finalJob(f, '소상공인 지원 조사', '지원 대상은 상시 5명 미만 업체입니다.'), talk = finalTalk(f.sql, '봄 행사 날짜');
  const ui = await screen(f, '#results'), page = () => ui.html().split('class="of-page')[1];
  await ui.settle(() => /<h3>소상공인 지원 조사/.test(page()));
  await ui.res('view', one.id);
  await ui.settle(() => /rs-detail/.test(page()));
  assert.match(page(), new RegExp('data-value="next" data-id="' + one.id + '">이어서 맡기기<.*?data-value="next-post" data-id="' + one.id + '">SNS 글로 만들기<', 's'));
  await ui.res('next', one.id);
  await ui.settle(() => /class="ask-from"/.test(ui.html()));
  assert.equal(ui.ctx.location.hash, '#office');
  assert.match(ui.html(), /class="ask-from"[^>]*>.*?소상공인 지원 조사.*?data-value="from-off"/s);
  ui.ctx.fill('표 하나로 바꿔 줘');
  await ui.ask('start');
  await ui.settle(() => /class="ask-said"/.test(ui.html()));
  const row = f.sql.prepare('SELECT title,source FROM ieum_plan_request ORDER BY id DESC LIMIT 1').get();
  assert.match(row.title, /표 하나로 바꿔 줘 · ‘소상공인 지원 조사’에 이어서/);
  assert.match(row.source, /\[이어 갈 글 · 업무 #\d+\] 소상공인 지원 조사\n지원 대상은 상시 5명 미만 업체입니다\./);
  assert.doesNotMatch(ui.html(), /class="ask-from"/, '맡긴 뒤에는 떼어 둔다');
  // 의논의 결론과 지식 창고의 글에서도
  await ui.ctx.visit('#results');
  await ui.res('view', 'room-' + talk);
  await ui.settle(() => /추천안과 다음 조치/.test(page()));
  assert.match(page(), new RegExp('data-value="next" data-id="room-' + talk + '"'));
  await ui.res('next-post', 'room-' + talk);
  await ui.settle(() => /class="ask-plan"/.test(ui.html()));
  assert.match(ui.html(), /봄 행사 날짜/);
  assert.match(ui.html(), /aria-pressed="true">게재</, 'SNS 글로 만들기는 게재로 끝나는 계획이 바로 펼쳐진다');
  await f.api('/api/knowledge', { action: 'import', consent: true, notes: [{ path: '분야/창업.md', text: '# 창업 메모\n\n상가 임대 조건 정리' }] });
  const note = (await f.api('/api/knowledge', { action: 'list' })).notes.find((n) => n.source === 'vault');
  await ui.ctx.visit('#results');
  await ui.res('tab', 'store');
  await ui.ctx.know();
  await ui.res('read', note.id);
  assert.match(ui.html('#modal'), new RegExp('data-value="next" data-id="note-' + note.id + '">이어서 맡기기'));
  await ui.res('next', 'note-' + note.id);
  await ui.settle(() => /class="ask-from"[^>]*>.*?창업 메모/s.test(ui.html()));
  await new Promise((r) => setTimeout(r, 300));
});
