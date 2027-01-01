// 3D 현황판(ui/stage.js·ui/scene3d.js): 비서의 자리와 길, 요약, 새 소식, 누르는 단추가 작업실과 같은 기록을 쓰는지 본다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const names = { owner: '관리자', pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록' };
const labels = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
const read = (f) => readFileSync(f, 'utf8');
const load = () => {
  const ctx = { names, labels, workers: labels.slice(1), h: (s) => String(s), icon: (k) => `<i-${k}>`, avatar: (k) => `<av-${k}>` };
  runInNewContext(read('ui/scene3d.js') + '\n;' + read('ui/office.js') + '\n;' + read('ui/stage.js') +
    ';Object.assign(this,{m3,shapes:sceneShapes,view:officeView,react:officeReact,places:stagePlaces,route:stageRoute,blocks:stageBlocks,sum:stageSum,news:stageNews,hud:stageHud,board3d,scene3d});', ctx);
  return ctx;
};
const row = (k, place, mood, more = {}) => ({ k, place, mood, say: '', tag: '일하는 중', note: '', jobs: 0, job: null, room: null, ...more });
const plain = (v) => JSON.parse(JSON.stringify(v));

test('3D 현황판 · 비서는 작업실 기록의 자리에 서고, 둘이 같은 곳에 서지 않는다', () => {
  const { places } = load();
  for (const place of ['bench', 'meet', 'rest', 'door']) {
    const at = Object.values(plain(places(labels.map((k) => row(k, place, 'idle')))));
    assert.equal(at.length, 6);
    for (let i = 0; i < 6; i++) for (let j = 0; j < i; j++) assert.ok(Math.hypot(at[i].x - at[j].x, at[i].z - at[j].z) > 1.1, `${place}에서 ${i}·${j}번이 겹친다`);
  }
  const mixed = plain(places([row('duet', 'bench', 'work'), row('grok', 'door', 'out')]));
  assert.ok(mixed.grok.x < -9.5, '안 온 비서는 문 밖에 있다');
  assert.ok(mixed.duet.x > -9.5);
});

test('3D 현황판 · 걸어가는 길은 책상과 탁자를 뚫지 않고, 문 밖에서는 문으로 들어온다', () => {
  const { places, route, blocks } = load(), rows = labels.map((k) => row(k, 'bench', 'idle'));
  const desk = plain(places(rows)), meet = plain(places(rows.map((r) => ({ ...r, place: 'meet' })))), out = plain(places(rows.map((r) => ({ ...r, place: 'door' }))));
  const inside = (x, z) => plain(blocks).some((b) => x > b[0] + 0.05 && x < b[1] - 0.05 && z > b[2] + 0.05 && z < b[3] - 0.05);
  for (const k of labels) for (const [a, b] of [[desk[k], meet[k]], [out[k], desk[k]], [meet[k], desk.duet]]) {
    const path = [a, ...plain(route(a, b))];
    assert.deepEqual([path.at(-1).x, path.at(-1).z], [b.x, b.z], '끝은 가려던 자리');
    for (let i = 1; i < path.length; i++) for (let t = 0; t <= 1; t += 0.02) {
      const x = path[i - 1].x + (path[i].x - path[i - 1].x) * t, z = path[i - 1].z + (path[i].z - path[i - 1].z) * t;
      assert.ok(!inside(x, z), `${k}: (${x.toFixed(1)}, ${z.toFixed(1)})에서 가구를 뚫는다`);
    }
  }
});

test('3D 현황판 · 맨 위 요약은 일하는 수와 손이 필요한 것을 말하고, 0인 것은 줄인다', () => {
  const { sum } = load();
  const rows = [row('pickle', 'bench', 'idle'), row('duet', 'bench', 'work'), row('muse', 'bench', 'work'), row('dots', 'bench', 'lost'), row('gemini', 'door', 'out'), row('grok', 'rest', 'rest')];
  assert.deepEqual(plain(sum(rows, { got: [], doing: [1, 2], check: [3], done: [] }, [{ status: 'open' }])),
    [{ text: '일하는 중 2명', tone: 'on' }, { text: '의논 1건', tone: 'on' }, { text: '확인 필요 1건', tone: 'due' }, { text: '연결 끊김 1명', tone: 'bad' }, { text: '쉬는 중 1명', tone: '' }]);
  assert.deepEqual(plain(sum([row('pickle', 'bench', 'idle')], { got: [], doing: [], check: [], done: [] }, [])), [{ text: '하는 일이 없습니다', tone: '' }]);
});

test('3D 현황판 · 기록이 달라지면 무슨 일이 있었는지 한 줄로 남긴다', () => {
  const { news, react } = load();
  const was = [row('duet', 'bench', 'work', { jobs: 1, note: '안내문' }), row('muse', 'door', 'out'), row('dots', 'bench', 'work', { jobs: 1 }), row('grok', 'bench', 'idle')];
  const now = [row('duet', 'bench', 'idle'), row('muse', 'bench', 'idle'), row('dots', 'bench', 'lost'), row('grok', 'bench', 'work', { jobs: 1, note: '봄 행사' })];
  assert.deepEqual(plain(news(was, now, react(was, now, [], []))), ['듀엣이 ‘안내문’을 마쳤습니다', '뮤즈가 들어왔습니다', '닷츠의 연결이 끊겼습니다', '그록이 ‘봄 행사’를 받았습니다']);
  assert.deepEqual(plain(news([], now, {})), [], '처음 열었을 때는 적지 않는다');
});

test('3D 현황판 · 비서마다 누르는 단추가 있고, 옆 창은 작업실과 같은 카드를 쓴다', () => {
  const { hud } = load();
  const rows = [row('pickle', 'bench', 'idle', { main: true, tag: '기다리는 중' }), row('duet', 'bench', 'work', { note: '안내문', job: 3 }), row('gemini', 'door', 'out', { tag: '아직 안 옴' }), row('grok', 'door', 'out', { tag: '아직 안 옴' })];
  const flow = { got: [], doing: [{ id: 'job-3', kind: '업무', title: '안내문', note: '1명 중 0명 냄', who: ['duet'] }], check: [], done: [] };
  const ui = hud({ rows, flow, rooms: [], side: '<aside class="of-card">카드</aside>', picked: 'duet', news: [], pause: '<button data-pause="open">일시정지</button>', flat: false, away: false });
  for (const r of rows) assert.match(ui.crew, new RegExp(`data-action="office-op" data-value="pick" data-id="${r.k}"`), r.k + ' 단추');
  assert.match(ui.crew, /data-id="duet"[^>]*aria-pressed="true"/);
  assert.match(ui.crew, /data-value="thing" data-id="job-3"[\s\S]*안내문/, '하는 일도 눌러 볼 수 있다');
  assert.equal(ui.side, '<aside class="of-card">카드</aside>');
  assert.match(ui.head, /data-value="call"[^>]*>모두 부르기 2/);
  assert.match(ui.head, /data-pause="open"/);
  assert.match(ui.head, /data-action="stage-op" data-value="close"/);
  const one = hud({ rows: rows.slice(0, 2), flow, rooms: [], side: '', picked: null, news: [], pause: '', flat: true, away: true });
  assert.doesNotMatch(one.head, /data-value="call"/, '모두 와 있으면 부르기가 없다');
  assert.match(one.note, /3D/, '3D를 그릴 수 없는 기기에는 까닭을 말한다');
  assert.match(one.note, /새 소식/, '오래 만지지 않아 멈춘 것도 말한다');
  const stop = hud({ rows, flow, rooms: [], side: '', picked: null, news: [], pause: '', flat: false, away: false, stopped: '내일 09:00에 다시 시작' });
  assert.match(stop.note, /일시정지 중 · 내일 09:00에 다시 시작[\s\S]*data-pause="resume"[^>]*>지금 다시 시작/, '멈춰 있으면 까닭과 푸는 단추를 그 자리에 보인다');
  for (const part of [...Object.values(ui), ...Object.values(one)]) assert.doesNotMatch(part, / style="/, '보안 규칙: 안에 적는 모양 금지');
});

test('3D 현황판 · 3D를 못 쓰는 기기에서는 그리는 붓이 null이다', () => {
  const { scene3d } = load();
  assert.equal(scene3d({ getContext: () => null }), null);
  assert.equal(scene3d(null), null);
});

test('3D 현황판 · 모양의 겉면 방향과 화면 자리 셈이 맞는다', () => {
  const { shapes, m3 } = load();
  for (const k of ['box', 'can', 'star']) {
    const v = k === 'box' ? shapes.box(3) : shapes[k]();
    assert.equal(v.length % 18, 0, k + ': 세모로 떨어진다');
    assert.ok(v.every(Number.isFinite), k);
    for (let i = 0; i < v.length; i += 6) assert.ok(Math.abs(Math.hypot(v[i], v[i + 1], v[i + 2]) - 1) < 1e-6, k + ': 겉면 방향의 길이가 1');
  }
  const vp = m3.mul(m3.lens(0.6, 1.5, 0.1, 100), m3.look([0, 5, 10], [0, 0, 0])), [x, y] = m3.spot(vp, 0, 0, 0);
  assert.ok(Math.abs(x - 0.5) < 1e-9 && Math.abs(y - 0.5) < 1e-9, '보는 곳은 화면 가운데');
  assert.ok(m3.spot(vp, 2, 0, 0)[0] > 0.5 && m3.spot(vp, 0, 2, 0)[1] < 0.5, '오른쪽은 오른쪽에, 위는 위에');
  assert.equal(m3.spot(vp, 0, 10, 20), null, '뒤에 있는 것은 자리가 없다');
});

test('3D 현황판 · 작업실에 여는 단추가 있고, 화면 묶음에 들어 있다', () => {
  assert.match(read('ui/office.js'), /data-action="stage-op" data-value="open"/);
  assert.match(read('ui/app.js'), /case 'stage-op'/);
  // 설치 꾸러미에 빠진 파일이 없는지는 installation.test.mjs가 본다
  assert.match(read('scripts/build.mjs'), /'scene3d','stage'[\s\S]*ui\/stage\.css/);
  assert.doesNotMatch(read('ui/stage.js') + read('ui/scene3d.js'), /\bapi\(|fetch\(/, '현황판은 서버에 따로 묻지 않는다');
});

test('비서 카드 · 그 비서 때문에 멈춘 일만 보이고, 바로 넘기거나 다시 부를 수 있다', () => {
  const ask = { kind: 'ask', id: 4, role: 'muse', target: 'duet', title: '안내문', record: 9, why: 'mine' };
  const ctx = { names, labels, DEMO: false, isOwner: () => true, h: (s) => String(s), dueNow: () => 0, dueClock: () => '',
    state: { managed: [ask], care: [{ id: 4, kind: 'late', roles: ['muse'], managed: true, title: '안내문' }, { id: 7, kind: 'waiting', roles: ['dots'], managed: true, title: '행사 정리', days: 2 }] } };
  runInNewContext(read('ui/care.js') + ';this.card=careFor;', ctx);
  assert.match(ctx.card('muse'), /data-care="hand" data-id="4"[^>]*>듀엣에게 넘기기/);
  assert.equal(ctx.card('muse').match(/<li/g).length, 1, '같은 일은 한 번만');
  assert.match(ctx.card('dots'), /data-care="nudge" data-id="7"[^>]*>다시 부르기/);
  assert.equal(ctx.card('grok'), '', '늦은 일이 없으면 비운다');
});
