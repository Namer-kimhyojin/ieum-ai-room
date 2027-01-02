// 긴 일: 하루에 끝나지 않는 일을 회차로 나눠 이어 간다. 표는 0059, 협업 방식은 shared/course-ways.js.
// 회차 하나는 지금 있는 길로 맡긴다 — 쌓기(pile)는 지식 노트 업무, 게재(post)는 콘텐츠, 이어 가는 업무(report)는 순차·배정 업무.
// 끝난 회차는 짧은 메모(한 일·다음 할 일)만 남겨 다음 회차에 넘긴다. 지난 글을 통째로 다시 읽히지 않아 토큰을 아낀다.
// 끊기지 않게: 회차가 막히면 늦은 일 챙기기(worker/manager.js)가 부르고 넘긴다. 시작하지 못하면 1시간마다 다시 해 본다.
//   회차가 버려지면 다음 회차로 넘어가고, 두 번 잇달아 버려지면 쉬면서 나에게 묻는다.
// 예) ‘지원사업 동향 쌓기’ 매주 월 09:00 · 8회 → 월요일마다 지식 노트 한 건, 8회차에는 지금까지를 묶는다
const courseMax = { open: 5, turns: 60, title: 120, aim: 2000, tell: 500, brief: 400, next: 300, lead: 86400, late: 3 * 3600, retry: 3600, stuck: 600 };
const courseBy = '이음 · 긴 일'; // 회차를 이음이 마감했을 때 최종 보고를 낸 곳(final_via)
const courseAxes = Object.keys(courseWays);
const courseSlot = (repeat, after) => contentSlot(repeat, after);
// 마감 앞에 시작해야 하는 시간. 게재는 정한 시각에 올라가야 하므로 하루 앞서 만들기 시작한다.
const courseLead = (b) => (b.axis === 'post' ? courseMax.lead : 0);
// 최종 보고에서 다음 회차에 넘길 것만 꺼낸다. 예) '한 일 정리\n## 다음 할 일\n- 4월 공고 확인' → { brief: '한 일 정리', next: '4월 공고 확인' }
function courseCarry(text) {
  const lines = String(text || '').split('\n'), at = lines.findIndex((l) => /^\s*(?:#{1,6}\s*|\*\*)?다음(?:에)?\s*할\s*일\s*(?:\*\*)?\s*[:：]?/.test(l));
  const flat = (list, max) => [...list.map((l) => l.replace(/^\s*(?:#{1,6}|[-*•]|\d+[.)])\s*/, '').replace(/\*\*|`/g, '').trim()).filter((l) => l && !/^(분야|꼬리표)\s*[:：]/.test(l)).join(' / ')].slice(0, max).join('');
  if (at < 0) return { brief: flat(lines, courseMax.brief), next: '' };
  const stop = lines.findIndex((l, i) => i > at && /^\s*#{1,6}\s/.test(l)), end = stop < 0 ? lines.length : stop;
  const same = lines[at].replace(/^.*?할\s*일\s*(?:\*\*)?\s*[:：]?/, '');
  return { brief: flat([...lines.slice(0, at), ...lines.slice(end)], courseMax.brief), next: flat([same, ...lines.slice(at + 1, end)], courseMax.next) };
}
// 회차에 줄 글. 앞 회차 메모와 이번에 할 일만 담는다.
function courseSource(c, n, past) {
  const b = c.body, last = past.at(-1), end = n >= b.turns, done = past.filter((t) => t.status === 'done');
  return [
    `[긴 일] ${c.title} · ${n}회차(모두 ${b.turns}회)${end ? ' · 마지막 회차' : ''}`,
    '[목표] ' + b.aim,
    ...(last?.brief ? [`[지난 회차 · ${last.n}회차] ` + last.brief] : []),
    ...(done.length > 1 ? ['[앞에서 한 것] ' + done.slice(-8, -1).map((t) => t.n + '회차 ' + [...String(t.brief || '')].slice(0, 60).join('')).join(' · ')] : []),
    '[이번에 할 일] ' + (b.tell || (end ? '지금까지 한 것을 묶어 한 편으로 마무리합니다.' : last?.next || (n === 1 ? '목표에서 가장 먼저 할 한 부분을 정해 시작합니다.' : '앞에서 하지 않은 다음 부분을 정해 진행합니다.'))),
    '[지킬 것] 앞 회차에 한 것을 다시 조사하거나 다시 쓰지 않습니다. 이번 회차의 몫만 끝냅니다.' + (end ? '' : ' 최종 보고의 끝에 ‘## 다음 할 일’을 두고 다음 회차에서 할 것을 1줄에서 3줄로 적습니다.'),
  ].join('\n');
}
// 게재의 주제 한 줄(500자까지). 예) ‘동네 빵 이야기 · 3번째 글. 이번에는: … · 겹치지 않게 뺄 것: …’
function courseTopic(c, n, past, note) {
  const b = c.body, told = past.filter((t) => t.brief).slice(-5).map((t) => [...t.brief].slice(0, 40).join('')).join(', ');
  return [...`${b.aim.replace(/\s+/g, ' ')} · ${n}번째 글` + (note ? `. 지식 창고 #${note.id} ‘${note.title}’의 내용으로 쓰기` : '') + (b.tell ? '. 이번에는: ' + b.tell.replace(/\s+/g, ' ') : '') + (told ? '. 앞에서 다뤄 뺄 것: ' + told : '')].slice(0, 500).join('');
}
const courseRow = (r) => ({ ...r, body: JSON.parse(r.body) });
const courseOne = async (db, owner, id) => {
  ensure(Number.isSafeInteger(id) && id > 0, 400, '긴 일 번호를 넣으세요.');
  const r = await first(db, 'SELECT * FROM ieum_course WHERE owner=? AND id=?', owner, id);
  ensure(r, 404, '긴 일을 찾을 수 없습니다.');
  return courseRow(r);
};
const courseTurnsOf = (db, id) => all(db, 'SELECT * FROM ieum_course_turn WHERE course_id=? ORDER BY n', id);
// 회차마다 그 회차의 업무 번호(job)까지. 메인이 나눈 회차와 글은 배정 요청을 거쳐 업무가 된다
const courseJobsOf = (db, id) => all(db, `SELECT t.*,coalesce((SELECT j.id FROM ieum_job j WHERE j.owner=t.owner AND j.request_id=t.request_id),(SELECT p.job_id FROM ieum_plan_request p WHERE p.owner=t.owner AND p.request_id=t.request_id)) AS job
  FROM ieum_course_turn t WHERE t.course_id=? ORDER BY t.n`, id);
const courseSet = (db, c, set) => run(db, `UPDATE ieum_course SET ${Object.keys(set).map((k) => k + '=?').join(',')},updated_at=? WHERE id=?`, ...Object.values(set), stamp(), c.id);
// 일할 수 있는 비서: 켜 두었고 연결된 비서
async function courseAble(db, owner) {
  const off = await roleOffList(db, owner), reach = await deliverableReach(db, owner), on = workers.filter((r) => !off.includes(r));
  const able = on.filter((r) => reach.has ? reach.has(r) : reach.includes ? reach.includes(r) : reach[r]);
  return able.length ? able : on;
}
// 회차 시작. 줄을 먼저 적은 쪽만 맡긴다. 끊겨서 줄만 남았으면 같은 요청 번호로 다시 맡긴다(두 벌은 생기지 않는다).
async function courseBegin(env, c, { again = null, slot = null } = {}) {
  const db = env.DB, { owner } = c, past = (await courseTurnsOf(db, c.id)).filter((t) => t.status !== 'open'), b = c.body, now = stamp();
  const n = again?.n ?? past.length + 1, request = 'course-' + c.id + '-' + n;
  if (!again && !(await first(db, `INSERT INTO ieum_course_turn(course_id,n,owner,request_id,status,at) SELECT ?,?,?,?,'open',? WHERE EXISTS (SELECT 1 FROM ieum_course WHERE id=? AND status='on')
    ON CONFLICT DO NOTHING RETURNING n`, c.id, n, owner, request, now, c.id))) return false;
  const user = { owner, role: 'owner' }, way = courseWays[b.axis][b.way];
  try {
    // 분야의 쌓기(worker/field.js): 무엇을 팔지는 분야가 정한다. 팔 질문이 없으면 이번 차례를 쉰다.
    if (b.field) {
      if (!(await fieldBegin(db, c, n, request, user, again))) {
        await run(db, "DELETE FROM ieum_course_turn WHERE course_id=? AND n=? AND status='open'", c.id, n);
        await courseSet(db, c, { problem: null, next_at: courseSlot(b.repeat, now) });
        return false;
      }
    } else if (b.axis === 'post') {
      // 지식에서 꺼내 쓰기: 아직 쓰지 않은 가까운 글 하나. 없으면 목표만으로 쓴다.
      const note = b.way === 'digest' ? (await knowledgeFind(db, owner, b.aim, { limit: 20, min: 0.1 })).map((x) => x.note).find((x) => !(b.used || []).includes(x.id)) : null;
      await contentStart(env, owner, { request_id: request, topic: courseTopic(c, n, past, note), ...(b.channels ? { channels: b.channels } : {}), ...(slot ? { publish_at: slot } : {}), ...(b.review ? { mode: 'review' } : {}) }, null, note);
      if (note) b.used = [...(b.used || []), note.id].slice(-200);
    } else {
      const able = (await courseAble(db, owner)).filter((r) => !b.roles?.length || b.roles.includes(r)), name = [...c.title].slice(0, 120).join('') + ' · ' + n + '회차', source = courseSource(c, n, past);
      ensure(able.length, 409, '맡길 수 있는 비서가 없습니다. 비서를 켜거나 연결하세요.');
      const seats = courseSeats(way, able);
      if (!seats.length) await planAction(db, user, { action: 'create', request_id: request, title: (b.axis === 'pile' ? '지식 노트 · ' : '') + name, source, ...(b.axis === 'pile' ? { directive: knowledgeRules } : {}), roles: able, roles_locked: false, workflow: 'parallel', dispatch: true, refine: true, report: { role: 'pickle' } });
      else await create(db, user, { request_id: request, title: (b.axis === 'pile' ? '지식 · ' : '') + name, source, refine: 'keep', roles: seats.map((s) => s.role), tasks: Object.fromEntries(seats.map((s) => [s.role, s.task])),
        ...(seats.length > 1 ? { workflow: 'sequential', order: seats.map((s) => s.role), delay_minutes: 120 } : { workflow: 'parallel', dispatch: true, delay_minutes: 120 }) }, 'pickle');
    }
  } catch (e) {
    const why = e instanceof Issue ? e.message : '회차를 시작하지 못했습니다.';
    await run(db, "DELETE FROM ieum_course_turn WHERE course_id=? AND n=? AND status='open'", c.id, n);
    await courseSet(db, c, { problem: why.slice(0, 300), body: JSON.stringify({ ...b, retry: now + courseMax.retry }) });
    return false;
  }
  delete b.tell;
  delete b.retry;
  await courseSet(db, c, { body: JSON.stringify(b), problem: null, next_at: courseSlot(b.repeat, Math.max(now, slot ?? now) + (b.axis === 'post' && !slot ? courseMax.lead : 0)) });
  return true;
}
// 하는 중인 회차가 어떻게 됐나. 예) 업무 최종 보고가 저장됨 → { done: true, text: '…' }
async function courseLook(db, c, t) {
  if (c.body.axis === 'post') {
    const r = await first(db, `SELECT c.id,c.job_id,c.cancelled_at,c.title,p.status,p.texts,pr.cancelled_at AS dropped FROM ieum_content c LEFT JOIN ieum_post p ON p.content_id=c.id LEFT JOIN ieum_plan_request pr ON pr.owner=c.owner AND pr.request_id=c.request_id
      WHERE c.owner=? AND c.request_id=?`, c.owner, t.request_id);
    if (!r) return { none: true };
    if (r.status === 'done') { const x = JSON.parse(r.texts); return { done: true, job: r.job_id, text: x.all || Object.values(x).find(Boolean) || r.title }; }
    return r.cancelled_at || r.dropped || ['failed', 'cancelled'].includes(r.status) ? { lost: r.status === 'failed' ? '글을 올리지 못했습니다' : '글을 그만두었습니다' } : { job: r.job_id, state: r.status === 'review' ? 'review' : r.status === 'scheduled' ? 'booked' : 'work' };
  }
  const r = await first(db, `SELECT j.id,j.final,j.closed_at,j.flow,j.roles,${workers.map((w) => 'j.' + w).join(',')},p.id AS plan,p.cancelled_at AS dropped FROM (SELECT ? AS o,? AS q) x LEFT JOIN ieum_plan_request p ON p.owner=x.o AND p.request_id=x.q
    LEFT JOIN ieum_job j ON j.owner=x.o AND (j.request_id=x.q OR j.id=p.job_id)`, c.owner, t.request_id);
  if (r.final) return { done: true, job: r.id, text: r.final };
  if (r.closed_at || (r.dropped && !r.id)) return { lost: '업무를 끝내지 않고 닫았습니다' };
  return r.id || r.plan ? { job: r.id, state: 'work', ready: r.id && courseWays[c.body.axis][c.body.way].seats ? courseReady(r) : null } : { none: true };
}
// 자리를 정해 맡긴 회차는 마지막 비서의 글이 곧 완성본이다. 메인이 다시 읽고 옮겨 쓰지 않도록 이음이 그대로 마감한다.
// 예) 듀엣 초안 → 닷츠 완성 → 닷츠의 글로 마감(피클을 부르지 않는다)
function courseReady(r) {
  const flow = r.flow ? JSON.parse(r.flow) : null, seats = JSON.parse(r.roles), last = flow ? flow.sequence.filter((x) => x !== 'pickle').at(-1) : seats[0];
  return (flow ? flow.active === 'pickle' && !flow.blocked : seats.every((x) => r[x])) && r[last] ? { text: r[last], ...(flow ? { version: flow.version } : {}) } : null;
}
// 회차를 마친다. 끝까지 했으면 긴 일도 끝내고, 두 번 잇달아 버려졌으면 쉬면서 묻는다.
async function courseEnd(db, c, t, got) {
  const carry = got.done ? courseCarry(got.text) : { brief: got.lost, next: '' }, now = stamp();
  if (!(await first(db, "UPDATE ieum_course_turn SET status=?,brief=?,next=?,done_at=? WHERE course_id=? AND n=? AND status='open' RETURNING n", got.done ? 'done' : 'lost', carry.brief, carry.next || null, now, c.id, t.n))) return;
  // 쌓기는 지식 노트라 저절로 들어간다. 나머지는 고른 대로 회차 결과를 지식 창고에 넣는다.
  if (c.body.field) await fieldEnd(db, c, t, got);
  if (got.done && c.body.keep && got.job) await contentSafe(() => knowledgeKeep(db, c.owner, [got.job]), 0);
  // 회차마다 완료 확정을 누르지 않게 닫는다. 결과는 결과물 선반에서 기다리고, 고칠 것은 다음 회차에 부탁한다.
  if (got.done && got.job && c.body.axis !== 'post') await knowledgeClose(db, c.owner, [got.job], 'system');
  if (t.n >= c.body.turns) return courseSet(db, c, { status: 'done', next_at: null, problem: null });
  const before = got.done ? null : await first(db, 'SELECT status FROM ieum_course_turn WHERE course_id=? AND n=?', c.id, t.n - 1);
  if (before?.status === 'lost' && c.status !== 'done') await courseSet(db, c, { status: 'hold', problem: '두 회차가 잇달아 끝나지 못해 쉬고 있습니다. ' + got.lost + '. 살펴본 뒤 이어서 하세요.' });
}
const courseSeen = new Map();
async function courseTick(env, owner, force = false) {
  const db = env.DB, now = stamp();
  if (!force && now - (courseSeen.get(owner) || 0) < 60) return false;
  courseSeen.set(owner, now);
  return contentSafe(async () => {
    // 끝낸 긴 일이라도 하던 회차는 마저 거둔다
    if (!(await first(db, "SELECT 1 AS y WHERE EXISTS (SELECT 1 FROM ieum_course WHERE owner=?1 AND status<>'done') OR EXISTS (SELECT 1 FROM ieum_course_turn WHERE owner=?1 AND status='open')", owner)) || (await roomPause(db, owner))) return false;
    for (const t of await all(db, "SELECT * FROM ieum_course_turn WHERE owner=? AND status='open' LIMIT 10", owner)) {
      const c = await courseOne(db, owner, t.course_id), look = await courseLook(db, c, t);
      let got = look;
      if (look.ready) {
        try { await save(db, { owner, role: 'pickle', system: courseBy }, { id: look.job, ...look.ready }, true); got = { done: true, job: look.job, text: look.ready.text }; } catch (e) { if (!(e instanceof Issue)) throw e; } // 그사이 차례가 바뀌었다. 다음 점검에서 다시 본다
      }
      if (got.done || got.lost) await courseEnd(db, c, t, got);
      else if (got.none && now - t.at > courseMax.stuck) await (c.status === 'done' ? courseEnd(db, c, t, { lost: '시작하지 못한 채 끝냈습니다' }) : courseBegin(env, c, { again: t, slot: null }));
    }
    // 한 번에 하나만 시작한다(무료 저장소의 조회 한도). 나머지는 다음 점검에서 이어 간다.
    const due = await first(db, `SELECT * FROM ieum_course c WHERE owner=?1 AND status='on' AND next_at-CASE json_extract(body,'$.axis') WHEN 'post' THEN ${courseMax.lead} ELSE 0 END<=?2 AND coalesce(json_extract(body,'$.retry'),0)<=?2
      AND NOT EXISTS (SELECT 1 FROM ieum_course_turn t WHERE t.course_id=c.id AND t.status='open') ORDER BY next_at,id LIMIT 1`, owner, now);
    if (!due) return false;
    const c = courseRow(due);
    // 올릴 시각이 세 시간도 남지 않은 글은 서두르지 않고 다음 요일로 넘긴다.
    if (c.body.axis === 'post' && c.next_at - now < courseMax.late) { await courseSet(db, c, { next_at: courseSlot(c.body.repeat, now + courseMax.late) }); return false; }
    if (!(await courseBegin(env, c, { slot: c.body.axis === 'post' ? c.next_at : null }))) return false;
    await pumpLive(env, owner, true);
    return true;
  }, false);
}
async function courseCron(env) {
  for (const { owner } of await contentSafe(() => all(env.DB, "SELECT owner FROM ieum_course WHERE status<>'done' UNION SELECT owner FROM ieum_course_turn WHERE status='open' LIMIT 20"), [])) {
    await courseTick(env, owner, true);
    await coursePush(env, owner);
  }
}
// 휴대폰 알림: 쉬면서 나를 기다리거나 시작하지 못한 긴 일만. 오전 9시~오후 9시
async function coursePush(env, owner) {
  const db = env.DB, hour = Math.floor(((stamp() + 32400) % 86400) / 3600);
  if (hour < 9 || hour >= 21) return;
  const rows = await all(db, "SELECT id,title,problem,status FROM ieum_course WHERE owner=? AND problem IS NOT NULL AND status<>'done' LIMIT 5", owner);
  await pushOnce(db, owner, rows, (r) => 'course:' + r.id + ':' + r.status + ':' + r.problem.slice(0, 40), async (news) =>
    (await ownerPush(db, owner, '이음 · 긴 일이 멈춰 있습니다', news[0].title + '. ' + news[0].problem)) ? [] : news);
}
// 화면에 보일 모양. 회차마다 무엇을 했고 어디로 이어지는지
async function courseView(db, c, full = true) {
  const turns = await courseJobsOf(db, c.id), open = turns.find((t) => t.status === 'open'), now = open ? await courseLook(db, c, open) : null, b = c.body;
  const done = turns.filter((t) => t.status === 'done').length;
  return { id: c.id, title: c.title, axis: b.axis, way: b.way, aim: b.aim, repeat: b.repeat, turns: b.turns, keep: !!b.keep, status: c.status, problem: c.problem, next_at: c.status === 'on' ? c.next_at : null, done, n: turns.length,
    ...(b.tell ? { tell: b.tell } : {}), ...(b.review ? { review: true } : {}), next: b.tell || turns.filter((t) => t.status !== 'open').at(-1)?.next || null,
    now: open ? { n: open.n, job: now.job ?? null, state: now.state ?? 'work', at: open.at } : null,
    ...(full ? { log: turns.filter((t) => t.status !== 'open').reverse().map((t) => ({ n: t.n, ok: t.status === 'done', brief: t.brief, at: t.done_at, job: t.status === 'done' ? t.job ?? null : null })) } : {}) };
}
// 분야의 쌓기는 분야 화면(worker/field.js)에서 보이므로 긴 일 목록에서 뺀다
const courseOwn = "json_extract(body,'$.field') IS NULL";
const courseRows = (db, owner) => all(db, "SELECT * FROM ieum_course WHERE owner=? AND " + courseOwn + " ORDER BY status='done',id DESC LIMIT 30", owner);
// 작업실과 메뉴가 쓰는 짧은 목록(state.courses). 끝난 것은 빼고, 표가 아직 없으면 빈 목록
const courseState = (db, owner) => contentSafe(async () => (await all(db, `SELECT c.id,c.title,c.status,c.problem,c.next_at,json_extract(c.body,'$.axis') AS axis,json_extract(c.body,'$.turns') AS turns,
  (SELECT count(*) FROM ieum_course_turn t WHERE t.course_id=c.id AND t.status='done') AS done,(SELECT n FROM ieum_course_turn t WHERE t.course_id=c.id AND t.status='open') AS n FROM ieum_course c WHERE c.owner=? AND c.status<>'done' AND ${courseOwn} ORDER BY c.id DESC LIMIT 10`, owner)), []);
function courseRepeatOf(r) {
  ensure(r && Array.isArray(r.days) && r.days.length && new Set(r.days).size === r.days.length && r.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6), 400, '요일을 하나 이상 고르세요.');
  ensure(typeof r.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.time), 400, '시각을 확인하세요. 예: 09:00');
  return { days: [...r.days].sort(), time: r.time };
}
const courseCount = (n) => (ensure(Number.isInteger(n) && n >= 2 && n <= courseMax.turns, 400, '회차는 2회에서 ' + courseMax.turns + '회 사이로 정하세요.'), n);
// POST /api/course (소유자만): overview 목록 · create 만들기 · now 지금 한 회차 · tell 다음 회차에 부탁 · edit 주기·회차 바꾸기 · hold 쉬기 · resume 이어서 · finish 여기서 끝내기
// quiet: 목록 없이 동작만 한다(worker/field.js가 쓴다)
async function courseAction(env, owner, data, quiet = false) {
  const db = env.DB, { action } = data || {}, now = stamp();
  const only = (...keys) => ensure(Object.keys(data).every((k) => k === 'action' || keys.includes(k)), 400, '이 요청에는 ' + keys.join(', ') + '만 넣으세요.');
  // daily: 콘텐츠의 정기 발행(따로 돈다). 긴 일 화면에서 함께 보인다
  const list = async () => quiet ? {} : ({ now: stamp(), daily: (await contentRule(db, owner))?.repeat ?? null, courses: await Promise.all((await courseRows(db, owner)).map((r) => courseView(db, courseRow(r)))) });
  if (action === 'overview') { only(); return contentSafe(list, { now, courses: [], pending: true }); }
  if (action === 'create') {
    only('request_id', 'title', 'aim', 'axis', 'way', 'repeat', 'turns', 'roles', 'keep', 'review', 'channels', 'first');
    const request = valid(data.request_id, 100, '요청 번호(request_id)'), title = valid(data.title, courseMax.title, '제목(title)'), aim = valid(data.aim, courseMax.aim, '목표(aim)');
    ensure(courseAxes.includes(data.axis) && courseWays[data.axis][data.way], 400, '협업 방식을 확인하세요.');
    ensure(['now', 'slot', undefined].includes(data.first), 400);
    for (const k of ['keep', 'review']) ensure(data[k] === undefined || typeof data[k] === 'boolean', 400);
    ensure(data.roles === undefined || (Array.isArray(data.roles) && data.roles.every((r) => workers.includes(r))), 400, '비서를 확인하세요.');
    if (data.axis === 'post') ensure(await contentRule(db, owner), 409, '먼저 콘텐츠 화면에서 계정 소개와 올릴 곳을 저장하세요.');
    const old = await first(db, 'SELECT id FROM ieum_course WHERE owner=? AND request_id=?', owner, request);
    if (old) return { ok: true, id: old.id, ...(await list()) };
    const { n } = await first(db, "SELECT count(*) AS n FROM ieum_course WHERE owner=? AND status<>'done' AND " + courseOwn, owner);
    ensure(n < courseMax.open, 409, '긴 일은 한꺼번에 ' + courseMax.open + '개까지 이어 갑니다. 하나를 끝낸 뒤 만드세요.');
    const repeat = courseRepeatOf(data.repeat), body = { axis: data.axis, way: data.way, aim, repeat, turns: courseCount(data.turns), keep: data.axis === 'report' ? data.keep === true : data.way === 'deepen', ...(data.roles?.length ? { roles: data.roles } : {}), ...(data.review ? { review: 1 } : {}), ...(data.channels ? { channels: contentChannels(data.channels) } : {}) };
    const row = await first(db, 'INSERT INTO ieum_course(owner,request_id,title,body,status,next_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?) RETURNING *', owner, request, title, JSON.stringify(body), 'on', courseSlot(repeat, now + (data.axis === 'post' ? 3 * 3600 : 0)), now, now);
    // 첫 회차는 기다리지 않고 바로 시작한다. 정한 요일부터 시작하려면 first: 'slot'
    if (data.first !== 'slot') await courseBegin(env, courseRow(row));
    return { ok: true, id: row.id, ...(await list()) };
  }
  ensure(['now', 'tell', 'edit', 'hold', 'resume', 'finish'].includes(action), 400, '할 일(action)을 확인하세요.');
  only('id', ...(action === 'tell' ? ['text'] : action === 'edit' ? ['repeat', 'turns', 'aim'] : []));
  const c = await courseOne(db, owner, data.id), b = c.body, open = await first(db, "SELECT n FROM ieum_course_turn WHERE course_id=? AND status='open'", c.id);
  ensure(c.status !== 'done', 409, '이미 끝난 긴 일입니다.');
  if (action === 'now') {
    ensure(!open, 409, open?.n + '회차를 하고 있습니다. 끝나면 이어서 합니다.');
    if (c.status === 'hold') { await courseSet(db, c, { status: 'on', problem: null }); c.status = 'on'; }
    if (!(await courseBegin(env, c))) ensure(false, 409, (await courseOne(db, owner, c.id)).problem || '회차를 시작하지 못했습니다.');
  } else if (action === 'tell') {
    const text = contentLine(data.text, courseMax.tell, '부탁');
    if (text) b.tell = text; else delete b.tell;
    await courseSet(db, c, { body: JSON.stringify(b) });
  } else if (action === 'edit') {
    if (data.aim !== undefined) b.aim = valid(data.aim, courseMax.aim, '목표(aim)');
    if (data.turns !== undefined) { const { n } = await first(db, 'SELECT count(*) AS n FROM ieum_course_turn WHERE course_id=?', c.id); ensure(courseCount(data.turns) >= n, 409, '이미 ' + n + '회차까지 했습니다. 그보다 크게 정하거나 ‘여기서 끝내기’를 누르세요.'); b.turns = data.turns; }
    if (data.repeat !== undefined) b.repeat = courseRepeatOf(data.repeat);
    await courseSet(db, c, { body: JSON.stringify(b), ...(data.repeat !== undefined ? { next_at: courseSlot(b.repeat, now + (b.axis === 'post' ? 3 * 3600 : 0)) } : {}) });
  } else if (action === 'hold') await courseSet(db, c, { status: 'hold', problem: null });
  else if (action === 'resume') await courseSet(db, c, { status: 'on', problem: null, next_at: courseSlot(b.repeat, now + (b.axis === 'post' ? 3 * 3600 : 0)) });
  else await courseSet(db, c, { status: 'done', next_at: null, problem: null }); // 하고 있는 회차의 업무는 그대로 남아 평소처럼 끝난다
  return { ok: true, id: c.id, ...(await list()) };
}
