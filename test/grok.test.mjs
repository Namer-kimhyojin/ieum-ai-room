// 그록 비서: 배정·제출·토론 참여·끄기가 다른 비서와 같은 규칙으로 동작한다. PC 연결 도구(짝 맞추기)에는 나오지 않는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './project-fixture.mjs';

test('그록 · 업무를 받아 결과를 내고, 여섯 명 토론에 참여하고, 끄면 빠진다', async (t) => {
  const f = fixture(t);
  const grok = await f.browser('grok');
  const job = await f.api('/api/jobs', { request_id: crypto.randomUUID(), title: '반응 조사', source: '축제 발표 반응', roles: ['duet', 'grok'] });
  const seen = (await f.api('/role-api/state', undefined, grok)).jobs.find((j) => j.id === job.id);
  assert.ok(seen, '그록은 배정된 업무를 본다');
  await f.api('/role-api/result', { id: job.id, text: 'X 반응 20건 · 긍정 12 · 출처 포함' }, grok);
  assert.equal(f.sql.prepare('SELECT grok FROM ieum_job WHERE id=?').get(job.id).grok, 'X 반응 20건 · 긍정 12 · 출처 포함');
  // 담당은 최대 다섯 명(듀엣·뮤즈·닷츠·제미나이·그록).
  const all5 = await f.api('/api/jobs', { request_id: crypto.randomUUID(), title: '전체 검토', source: '원문', roles: ['duet', 'muse', 'dots', 'gemini', 'grok'] });
  assert.ok(all5.id);
  let d = await f.api('/api/debate', { action: 'create', consent: true, request_id: crypto.randomUUID(), title: '주제', goal: '목표',
    participants: ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'], mode: 'free', rounds: 1 });
  d = d.room || d;
  assert.deepEqual(d.participants, ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok']);
  const out = await f.api('/api/roleswitch', { action: 'set', role: 'grok', enabled: false });
  assert.deepEqual(out.dropped, { jobs: 1, debates: 1 });
  assert.match(await f.denied('/role-api/state', undefined, grok, 403), /그록은 사용자가 꺼 두었습니다/);
});

test('휴대폰 알림 · 구독한 비서의 새 요청만 한 번 알리고, 서명(VAPID)을 붙이며, 문구는 pushpeek로 준다', async (t) => {
  const f = fixture(t);
  const sent = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith('https://fcm.googleapis.com/')) {
      sent.push({ url: String(url), auth: init.headers.Authorization });
      return new Response(null, { status: 201 });
    }
    return real(url, init);
  };
  t.after(() => { globalThis.fetch = real; });
  const key = await f.api('/api/push', { action: 'key' });
  assert.match(key.public_key, /^[A-Za-z0-9_-]{87}$/);
  assert.deepEqual(key.default_roles, ['pickle', 'muse', 'gemini', 'grok']);
  // 알려진 푸시 서비스 주소만 받는다.
  assert.match(await f.denied('/api/push', { action: 'subscribe', endpoint: 'https://evil.example/push', roles: ['grok'] }, undefined, 400), /알림 주소/);
  const endpoint = 'https://fcm.googleapis.com/fcm/send/abc123';
  await f.api('/api/push', { action: 'subscribe', endpoint, roles: ['grok'] });
  // 자동 실행으로 보낸 업무가 '새 요청'이 된다(손으로 만든 업무는 각 앱의 예약 확인이 가져간다).
  const auto = async (title, roles) => {
    const job = await f.api('/api/jobs', { request_id: crypto.randomUUID(), title, source: '원문', roles });
    await f.api('/api/dispatch', { id: job.id, confirm: true });
  };
  await auto('듀엣만', ['duet']);
  assert.equal(sent.length, 0, '구독하지 않은 비서의 요청은 알리지 않는다');
  await auto('반응 조사', ['grok']);
  assert.equal(sent.length, 1);
  assert.match(sent[0].auth, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{87}$/);
  await auto('듀엣만 2', ['duet']);
  assert.equal(sent.length, 1, '이미 알린 그록 요청은 다시 알리지 않는다');
  const note = await f.api('/api/pushpeek', {});
  assert.match(note.title, /새 요청 1건/);
  assert.match(note.body, /그록 1건/);
  // 다른 기기의 알림도 목록에서 끌 수 있다.
  const other = endpoint.slice(0, -4) + 'zz99';
  await f.api('/api/push', { action: 'subscribe', endpoint: other, roles: ['grok'], label: 'Windows' });
  await f.api('/api/push', { action: 'subscribe', endpoint: other, roles: ['muse'] }); // 저장해도 기기 이름은 남는다
  const row = (await f.api('/api/push', { action: 'list' })).subs.find((s) => s.roles[0] === 'muse');
  assert.equal(row.label, 'Windows');
  await f.api('/api/push', { action: 'remove', id: row.id });
  assert.equal((await f.api('/api/push', { action: 'list' })).subs.length, 1);
  await f.denied('/api/push', { action: 'remove', id: "x' OR 1=1" }, undefined, 400);
  await f.api('/api/push', { action: 'unsubscribe', endpoint });
  assert.equal((await f.api('/api/push', { action: 'list' })).subs.length, 0);
});

test('비서별 사용량 · 5분 안 연속 확인은 한 번, 할 일 유무와 처리 수를 세고 권장 조치를 준다', async (t) => {
  const f = fixture(t);
  const grok = await f.browser('grok');
  await f.api('/role-api/state', undefined, grok);
  let u = (await f.api('/api/usage', {})).roles;
  assert.deepEqual(u.map((r) => r.role), ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok']);
  const g0 = u.find((r) => r.role === 'grok');
  assert.equal(g0.daily.length, 7);
  // 오래 확인이 없던 그록에 할 일이 생기면 경고한다.
  const job = await f.api('/api/jobs', { request_id: crypto.randomUUID(), title: '반응', source: '원문', roles: ['grok'] });
  await f.api('/api/dispatch', { id: job.id, confirm: true });
  u = (await f.api('/api/usage', {})).roles;
  const g = u.find((r) => r.role === 'grok');
  assert.equal(g.waiting, 1);
  if (!g.checks) assert.match(g.advice.text, /확인이 없습니다/);
  // 하루 100회 확인 중 3회만 할 일이 있었다면 간격을 늘리라고 권한다.
  const owner = f.sql.prepare('SELECT owner FROM ieum_job LIMIT 1').get().owner;
  f.sql.prepare('DELETE FROM ieum_role_usage').run();
  const day = new Date((Math.floor(Date.now() / 1000) + 9 * 3600) * 1000).toISOString().slice(0, 10);
  f.sql.prepare("INSERT INTO ieum_role_usage(owner,role,day,checks,ready,done,last_check) VALUES(?,'grok',?,100,3,0,1)").run(owner, day);
  f.sql.prepare("INSERT INTO ieum_role_usage(owner,role,day,checks,ready,done,last_check) VALUES(?,'muse',?,0,0,2,null)").run(owner, day);
  u = (await f.api('/api/usage', {})).roles;
  const busy = u.find((r) => r.role === 'grok');
  assert.equal(busy.checks, 100);
  assert.equal(busy.daily[6], 100);
  assert.deepEqual(u.find((r) => r.role === 'muse').work, [0, 0, 0, 0, 0, 0, 2], '날마다 처리한 수(작업실의 ‘오늘 한 일’)');
  assert.deepEqual(busy.work, [0, 0, 0, 0, 0, 0, 0]);
  assert.equal(busy.idle, 0.97);
  assert.equal(busy.advice.level, 'tip');
  assert.match(busy.advice.text, /1시간 이상/);
  assert.equal(u.find((r) => r.role === 'muse').done, 2);
  assert.match(busy.advice.ask, /1시간에 한 번/);
  // 피클 앱 예약은 매일이 가장 짧아 간격을 줄이라고 하지 않는다.
  const often = f.sql.prepare("INSERT INTO ieum_role_usage(owner,role,day,checks,ready,done,last_check) VALUES(?,?,?,7,7,0,1)");
  for (const role of ['pickle', 'gemini']) often.run(owner, role, day);
  const advice = Object.fromEntries((await f.api('/api/usage', {})).roles.map((r) => [r.role, r.advice.text]));
  assert.match(advice.gemini, /간격을 줄이거나/);
  assert.doesNotMatch(advice.pickle, /간격/);
  assert.match(advice.pickle, /‘이음 확인’/);
  // PC 도구와 서버는 할 일이 있을 때만 AI를 부르므로 빈 확인이 많아도 줄이라고 하지 않는다.
  await f.api('/api/runnerset', { role: 'grok', runner: 'pc' });
  const byPc = (await f.api('/api/usage', {})).roles.find((r) => r.role === 'grok');
  assert.deepEqual([byPc.runner, byPc.advice.level, byPc.advice.ask], ['pc', 'ok', undefined]);
  assert.match(byPc.advice.text, /사용량이 들지 않습니다/);
  // 소유자만 본다.
  await f.denied('/role-api/usage', {}, grok);
});

test('휴대폰 알림 · 다섯 번 거절당해 멈추면 작업실이 읽는 답에 그 수를 싣고, ‘다시 켜기’ 한 번으로 다시 보낸다', async (t) => {
  const f = fixture(t), sent = [], real = globalThis.fetch;
  let answer = 403;
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith('https://fcm.googleapis.com/')) return real(url, init);
    sent.push(String(url));
    return new Response(null, { status: answer });
  };
  t.after(() => { globalThis.fetch = real; });
  const stopped = async () => (await f.api('/api/usage', {})).push_stopped;
  await f.api('/api/push', { action: 'key' });
  await f.api('/api/push', { action: 'subscribe', endpoint: 'https://fcm.googleapis.com/fcm/send/phone-000000000001', roles: ['grok'] });
  assert.equal(await stopped(), 0);
  f.sql.prepare('UPDATE ieum_push_sub SET fails=5').run();
  assert.equal(await stopped(), 1, '새 질문을 더 얹지 않고, 작업실이 1분에 한 번 읽는 사용량 답에 싣는다');
  // 알림 회사가 여전히 거절하면 멈춘 채로 두고 어느 기기인지 알려 준다(그 기기에서 주소를 새로 받는다).
  let out = await f.api('/api/push', { action: 'resume' });
  assert.deepEqual([out.resumed, out.stopped, out.left.map((s) => s.roles)], [0, 1, [['grok']]]);
  assert.equal(out.left[0].id, 'e-000000000001'.slice(-12));
  assert.equal(await stopped(), 1);
  // 받아 주면 다시 켜진다.
  answer = 201;
  out = await f.api('/api/push', { action: 'resume' });
  assert.deepEqual([out.resumed, out.stopped, out.left], [1, 0, []]);
  assert.equal(await stopped(), 0);
  assert.equal((await f.api('/api/push', { action: 'list' })).subs[0].stopped, false);
  assert.match((await f.api('/api/pushpeek', {})).title, /알림을 다시 켰습니다/);
  // 멈춘 기기가 없으면 아무것도 보내지 않는다.
  const before = sent.length;
  assert.deepEqual(await f.api('/api/push', { action: 'resume' }), { resumed: 0, stopped: 0, left: [] });
  assert.equal(sent.length, before);
  // 브라우저가 알림 주소를 지웠으면(410) 그 기기는 목록에서 빠진다.
  f.sql.prepare('UPDATE ieum_push_sub SET fails=5').run();
  answer = 410;
  out = await f.api('/api/push', { action: 'resume' });
  assert.deepEqual([out.resumed, out.stopped], [0, 0]);
  assert.equal((await f.api('/api/push', { action: 'list' })).subs.length, 0);
});
