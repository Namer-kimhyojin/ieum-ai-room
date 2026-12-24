import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { account, fixture, owner, other } from './project-fixture.mjs';

const workers = ['duet', 'muse', 'dots'];
const participants = ['pickle', ...workers];
const create = (extra = {}) => ({
  action: 'create',
  consent: true,
  request_id: crypto.randomUUID(),
  participants,
  parallel: true,
  title: '교육 시간',
  goal: '가상 교육의 시간대를 비교하세요.',
  options: ['오전', '오후'],
  rounds: 2,
  ...extra,
});
const write = ({ id, version }, action, data = {}) => ({
  action,
  id,
  version,
  request_id: crypto.randomUUID(),
  ...data,
});
const speak = (d, text, extra) => write(d, 'speak', { text, ...extra });
const get = ({ id }) => ({ action: 'get', id });
const next = { action: 'next' };
const ballot = { choice: 0, score: 4, text: '오전이 적합합니다.' };
async function setup(t) {
  const f = fixture(t);
  const admin = (a) => f.api('/api/debate', a);
  const actors = {};
  for (const role of participants) {
    const dots = role === 'dots';
    const auth = dots
      ? account(owner)
      : { Authorization: 'Bearer ' + (await f.api('/api/key', { role })).key };
    const tool = (name) => f.client(role, dots ? '/mcp' : '/bridge', name + (dots ? '_dots' : ''), auth);
    actors[role] = Object.assign(tool('ieum_debate'), {
      check: tool('ieum_checkin'),
      read: tool('ieum_read'),
      submit: tool('ieum_debate_speak'),
    });
  }
  return { f, admin, ...actors };
}

test('동시 발언 · 피클이 진행하고 세 비서가 같은 버전에서 각각 한 번 제출한다', async (t) => {
  const a = await setup(t);
  let d = await a.pickle(create({ moderated: true }));
  assert.deepEqual(d.pending, ['pickle']);
  for (const role of workers) assert.equal((await a[role](next)).room, null);
  for (let round = 1; round <= 2; round++) {
    d = await a.pickle(write(d, 'moderate', { text: round + '회차의 근거를 비교하세요.' }));
    assert.equal(d.round, round);
    assert.equal(d.turn, 'duet');
    assert.deepEqual(d.pending, workers);
    const listing = await a.muse({ action: 'list' });
    assert.equal(listing.rooms[0].parallel, true);
    assert.deepEqual(listing.rooms[0].pending, workers);
    const overview = await a.f.api('/api/automation', { action: 'overview' });
    assert.deepEqual(overview.items[0].actors, workers);
    const waiting = await a.pickle.check({});
    assert.equal(waiting.ready, 0);
    assert.deepEqual(waiting.items[0].actors, workers);
    for (const role of workers) {
      const { room } = await a[role].read(next);
      assert.equal(room.id, d.id);
      assert.match(room.guide, /동시 발언/);
      const q = await a[role].check({});
      assert.equal(q.ready, 1);
      assert.deepEqual(q.items[0].actors, [role]);
    }
    const args = (await a.duet.read(get(d))).speak_args;
    const duetWrite = {
      ...args,
      text: '교실을 확인했습니다.',
      ...(round === 1 ? { ballot, reviewed_file_ids: [] } : {}),
    };
    const writes = [speak(d, '대관비를 확인했습니다.'), speak(d, '주차 공간을 확인했습니다.')];
    const [muse, dots, receipt] = await Promise.all([
      a.muse(writes[0]),
      a.dots(writes[1]),
      a.duet.submit(duetWrite),
    ]);
    assert.deepEqual(
      [muse.version, dots.version, receipt.version].sort((x, y) => x - y),
      [d.version + 1, d.version + 2, d.version + 3],
    );
    assert.equal(receipt.saved, true);
    if (round === 1) assert.equal(receipt.voted, true);
    const replay = await a.duet({ action: 'speak', ...duetWrite });
    assert.equal(replay.message_id, receipt.message_id);
    assert.deepEqual(replay.pending, ['pickle']);
    assert.equal(replay.tally.voters, 1);
    assert.equal((await a.muse(writes[0])).version, replay.version);
    await a.dots({ ...writes[1], text: '다른 의견' }, true);
    await a.muse(speak(d, '재발언'), true);
    d = await a.admin(get(d));
    assert.equal(d.spoken, round * 3);
    assert.equal(d.chair_pending, true);
    assert.equal(d.messages.filter((m) => m.kind === 'speech').length, round * 3);
    assert.equal(d.parallelReads, undefined);
    assert.deepEqual(d.pending, ['pickle']);
  }
  d = await a.pickle(write(d, 'moderate', { text: '마지막 쟁점을 정리합니다.' }));
  assert.equal(d.status, 'report');
  assert.deepEqual(d.pending, ['pickle']);
  d = await a.pickle(
    write(d, 'conclude', {
      summary: '장단점 검토',
      agreement: '교육 진행',
      dissent: '시간대 이견',
      pending: '예약 확인',
      recommendation: '오전',
    }),
  );
  assert.equal(d.report.pending, '예약 확인');
  assert.deepEqual(d.pending, []);
  assert.equal(d.turn, null);
  assert.equal(d.status, 'final');
});

test('동시 발언 · 지정 답변, 일시 정지와 소유자 질문 뒤에 각자의 정규 발언권이 남는다', async (t) => {
  const { admin, duet, dots, muse, pickle } = await setup(t);
  let d = await admin(create());
  const old = d;
  d = await dots(speak(d, '근거를 알려주세요.', { target: 'muse' }));
  assert.deepEqual(d.pending, ['muse']);
  assert.equal(d.spoken, 1);
  await muse(speak(old, '일반 의견'), true);
  await duet(speak(d, '끼어들기'), true);
  assert.equal((await duet.check({})).ready, 0);
  assert.equal((await muse.check({})).ready, 1);
  d = await admin(write(d, 'pause'));
  assert.deepEqual(d.pending, []);
  assert.equal((await muse(next)).room, null);
  d = await admin(write(d, 'resume'));
  d = await muse(speak(d, '근거입니다.'));
  assert.equal(d.messages.at(-1).kind, 'answer');
  assert.deepEqual(d.pending, ['duet', 'muse']);
  assert.equal((await dots.check({})).ready, 0);
  assert.equal((await dots(next)).room, null);
  await muse(speak(old, '늦은 의견'), true);
  const before = d;
  d = await admin(write(d, 'note', { text: '진행 방식은?', target: 'pickle' }));
  assert.deepEqual(d.pending, ['pickle']);
  d = await pickle(speak(d, '자료 확인 후 참여합니다.'));
  assert.equal(d.spoken, 1);
  await duet(speak(before, '오래된 답변'), true);
  d = await muse(speak(d, '정규 발언'));
  assert.deepEqual(d.pending, ['duet']);
  d = await duet(speak(d, '첫 회차 마무리'));
  assert.equal(d.round, 2);
  assert.deepEqual(d.pending, workers);
  await duet(speak(before, '지난 회차 재사용'), true);
  d = await admin(write(d, 'enable_chair'));
  for (const k of [dots, duet, muse]) d = await k(speak(d, '두 번째 의견'));
  assert.equal(d.chair_pending, true);
  assert.deepEqual(d.pending, ['pickle']);
  d = await admin(write(d, 'stop'));
  assert.deepEqual(d.pending, []);
});

test('동시 발언 · 자료 교체와 관리자의 개입, 투표와 라운드가 바뀌면 앞서 받은 버전을 거부한다', async (t) => {
  const { admin, duet, muse, dots } = await setup(t);
  const initial = await admin(create());
  const { id } = initial;
  const one = await dots(speak(initial, '먼저 제출한 의견'));
  await muse(speak(initial, '뒤에 생긴 발언에 답글', { reply_to: one.messages.at(-1).id }), true);
  await muse(speak(initial, '오래된 질문', { target: 'duet' }), true);
  const bytes = Buffer.from('교육장 접근성');
  const { upload_id } = await admin({
    action: 'file_begin',
    id,
    name: '자료.txt',
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    consent: true,
  });
  await admin({ action: 'file_chunk', id, upload_id, index: 0, data: bytes.toString('base64') });
  const { file } = await admin({ action: 'file_finish', id, upload_id });
  assert.equal((await admin(get(one))).version, one.version);
  await muse(speak(initial, '추가된 자료 미확인'), true);
  const two = await muse(speak(one, '추가된 자료를 반영했습니다.'));
  await admin({ action: 'file_remove', id, file_id: file.file_id, consent: true });
  await duet(speak(one, '회수된 자료'), true);
  const end = await duet(speak(two, '마지막 의견'));
  assert.equal(end.round, 2);
  await dots(speak(initial, '이미 지난 라운드'), true);
  await duet(speak(two, '앞선 의견 중복 제출'), true);
  let d = await duet(speak(end, '두 번째 라운드'));
  d = await admin(write(d, 'note', { text: '추가 조건' }));
  await muse(speak(end, '조건 누락'), true);
  const before = d;
  d = await muse(write(d, 'vote', ballot));
  await dots(speak(before, '이미 지난 버전'), true);
  d = await dots(speak(d, '의견 변경'));
  const [ok, replay] = await Promise.all(
    Array(2)
      .fill(speak(d, '최종안'))
      .map((a) => muse(a)),
  );
  assert.equal(ok.version, replay.version);
  assert.equal(ok.status, 'report');
  assert.equal(ok.spoken, 6);
});

test('동시 발언 · 중복 참여, 미초대 역할, 역할 위조와 다른 계정 조회를 거부하고 순차 기본값을 지킨다', async (t) => {
  const { f, admin, duet, muse, dots, pickle } = await setup(t);
  await f.denied('/api/debate', create({ parallel: 'true' }));
  const normal = await admin(create({ parallel: false }));
  assert.equal(normal.pending, undefined);
  assert.equal(normal.turn, 'duet');
  await muse(speak(normal, '건너뛰기'), true);
  const smaller = await admin(create({ participants: ['pickle', 'muse', 'dots'] }));
  await duet(speak(smaller, '미초대'), true);
  await duet(get(smaller), true);
  await f.denied('/api/debate', get(smaller), account(other));
  await pickle(speak(smaller, '진행자가 대신 발언'), true);
  await dots(speak(smaller, '역할 위조', { role: 'muse' }), true);
  const q = await duet.check({});
  assert.deepEqual(
    q.items.map((i) => i.id),
    [normal.id],
  );
  const first = await dots(speak(smaller, '먼저 발언'));
  await dots(speak(smaller, '기존 버전'), true);
  await dots(speak(first, '새 버전으로 중복 발언'), true);
  assert.deepEqual(first.pending, ['muse']);
  const d = await muse(speak(smaller, '같은 버전에서 작성'));
  assert.equal(d.round, 2);
  assert.deepEqual(d.pending, ['muse', 'dots']);
  const old = await duet(speak(normal, '순서대로 진행'));
  await muse(speak(normal, '순차 토론 버전 오류'), true);
  assert.equal((await muse(speak(old, '순차 토론'))).turn, 'dots');
});

test('동시 발언 · 소유자에게 세 요청 문구를 구분해 보여 주고 뒤 순번의 작성 초안을 유지한다', async (t) => {
  const { admin, dots } = await setup(t);
  const d = await admin(create());
  const source = ['shared/debate.js', 'ui/debate.js'].map((file) => readFileSync(file, 'utf8')).join('\n;\n');
  function viewer(role) {
    const copied = [],
      events = [],
      reads = [];
    const ui = runInNewContext(source + '\n;discussion', {
      role,
      mode: 'debate',
      labels: participants,
      workers,
      isOwner: () => role === 'owner',
      names: { pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠', owner: '소유자' },
      h: (s) => String(s ?? ''),
      avatar: () => '',
      time: () => '',
      icon: () => '',
      // 제목 줄과 이음 줄은 ui/app.js에 있는 공통 틀이다
      pageHead: (title, note, actions = '') => '<h1>' + title + '</h1>' + note + actions,
      threadLine: (items) => items.map((x) => x.title).join(' · '),
      action: (title, _, s, c, attrs) => '<button ' + attrs + '>' + title + '</button>',
      state: {},
      window: {},
      document: { querySelectorAll: () => [] },
      modal: {},
      $: () => null,
      render() {},
      toast() {},
      setTimeout() {},
      clearTimeout() {},
      debateFiles: { panel: () => '' },
      liveHub: { open: (...args) => events.push(args) },
      navigator: { clipboard: { writeText: (text) => copied.push(text) } },
      api: async (name, req) => {
        reads.push(req);
        return admin(req);
      },
    });
    ui.show(d);
    const click = (value, recipient) => ui.click({ dataset: { value, recipient } });
    return { ui, copied, events, reads, click };
  }
  const owner = viewer('owner');
  for (const actor of workers) {
    assert.ok(owner.ui.page().includes('data-recipient="' + actor + '"'));
    await owner.click('prompt', actor);
  }
  assert.match(owner.copied[0], /ieum_debate_brief/);
  assert.match(owner.copied[1], /뮤즈.*pending.*muse/);
  assert.match(owner.copied[2], /ieum_read_dots.*pending.*dots/);
  await owner.click('duet-vote');
  assert.match(owner.copied[3], /vote_args.*reviewed_file_ids/s);
  await owner.click('comments');
  assert.deepEqual(owner.events, [['debate', d.id]]);
  const participant = viewer('dots');
  assert.ok(participant.ui.page().includes('id="dt-editor"'));
  assert.doesNotMatch(participant.ui.page(), /문구 복사|data-recipient=/);
  participant.ui.input({ dataset: { draft: 'text' }, value: '작성 도중' });
  await dots(speak(d, '다른 창에서 저장'));
  assert.equal(await participant.ui.sync(), false);
  assert.equal(participant.reads.length, 0);
  assert.match(participant.ui.page(), /작성 도중/);
  assert.equal(await owner.ui.sync(), true);
  assert.equal(owner.ui.activeRoom().version, d.version + 1);
  assert.doesNotMatch(owner.ui.page(), /data-recipient="dots"/);
  owner.ui.reset();
  assert.equal(owner.ui.activeRoom(), null);
});
