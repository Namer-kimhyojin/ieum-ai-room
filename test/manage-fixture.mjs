// 늦은 일 챙기기 시험(manage.test.mjs · manage-edge.test.mjs)이 함께 쓰는 도구. 실제 앱·외부 주소는 쓰지 않는다. 빌드한 Worker와 메모리 DB, 가짜 시계와 가짜 fetch만 쓴다.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { fixture, origin, owner, worker } from './project-fixture.mjs';

const hex = (n) => randomBytes(n).toString('hex');
// 2027년 1월 15일 13:00(한국 시간)
const ONE = 1_799_985_600;
const dotsHook = 'https://chatgpt.com/example/mcp-events/synthetic-callback';
const duetHook = 'https://api.anthropic.com/v1/claude_code/routines/trig_' + hex(12) + '/fire';

// 시계는 분으로 움직인다. 예) f.at(120) → 맡긴 지 120분 뒤로
function room(t, { start = ONE, open = true } = {}) {
  const f = fixture(t);
  let now = start;
  t.mock.method(Date, 'now', () => now * 1000);
  f.now = () => now;
  f.at = (minutes) => (now = start + minutes * 60);
  f.go = (minutes) => (now += minutes * 60);
  f.cron = () => worker.scheduled({ cron: '*/5 * * * *' }, f.env, null);
  f.job = async (roles, more = {}) => (await f.api('/api/jobs', { request_id: crypto.randomUUID(), title: '안내문', source: '1월 20일 14시', roles,
    ...(more.workflow ? {} : { dispatch: true }), ...more })).id;
  f.row = (id) => ({ ...f.sql.prepare('SELECT * FROM ieum_job WHERE id=?').get(id) });
  f.flow = (id) => JSON.parse(f.row(id).flow);
  f.log = (kind = 'nudge') => f.sql.prepare('SELECT * FROM ieum_manage WHERE kind=? ORDER BY id').all(kind).map((r) => ({ ...r }));
  f.asks = (role) => f.sql.prepare("SELECT event_id,at,seen,done,item_id FROM ieum_attention WHERE role=? AND scope='job' AND kind='job' ORDER BY rowid").all(role).map((r) => ({ ...r }));
  f.open = (role) => f.asks(role).filter((r) => r.done === null);
  f.pause = (until = 'manual') => f.api('/api/roompause', { action: 'pause', until });
  f.resume = () => f.api('/api/roompause', { action: 'resume' });
  const tools = {};
  f.tool = (role) => (tools[role] ||= connect(role));
  const connect = async (role) => {
    const { key } = await f.api('/api/key', { role });
    return (name, args) => f.client(role, '/bridge', name, { Authorization: 'Bearer ' + key })(args);
  };
  // 밖으로 나가는 부름을 센다: 닷츠 알림 · 듀엣 루틴 · 휴대폰
  f.sent = { dots: 0, duet: 0, phone: 0 };
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    url = String(url);
    if (url === dotsHook) {
      const event = JSON.parse(init.body);
      if (event.type === 'verification') return Response.json({ challenge: event.challenge });
      f.sent.dots++;
      return new Response(null, { status: 202 });
    }
    if (url === duetHook) {
      f.sent.duet++;
      return Response.json({ type: 'routine_fire', claude_code_session_id: 'session_synthetic' });
    }
    if (url.startsWith('https://fcm.googleapis.com/')) {
      f.sent.phone++;
      return new Response(null, { status: 201 });
    }
    throw Error('Unexpected external request ' + url);
  });
  f.dots = async () => {
    f.env.IEUM_EVENTS_KEY ||= hex(32);
    const out = await f.api('/mcp', { jsonrpc: '2.0', id: 1, method: 'events/subscribe', params: { name: 'ieum.attention', arguments: {},
      delivery: { mode: 'webhook', url: dotsHook, secret: 'whsec_' + randomBytes(32).toString('base64') } } });
    assert.ok(out.result?.id, JSON.stringify(out));
  };
  f.duet = async (key = true) => { // key: false → 이미 f.tool('duet')로 연결한 키를 그대로 쓴다
    f.env.IEUM_EVENTS_KEY ||= hex(32);
    if (key) await f.api('/api/key', { role: 'duet' });
    await f.api('/api/autonomy', { action: 'claude', op: 'connect', confirm: true, url: duetHook, token: ['sk', 'ant', 'oat01', hex(24)].join('-') });
  };
  f.phone = async (roles) => {
    await f.api('/api/push', { action: 'key' });
    await f.api('/api/push', { action: 'subscribe', endpoint: 'https://fcm.googleapis.com/fcm/send/phone-000000000001', roles });
  };
  f.note = () => ({ ...f.sql.prepare('SELECT title,body FROM ieum_push_note').get() });
  // 업무가 없을 때 한 번 열어 둔다. 여기서 기준 번호(0)가 적히고, 뒤에 만든 업무부터 챙긴다.
  f.ready = open ? f.api('/api/state') : Promise.resolve();
  return f;
}
const order = { workflow: 'sequential' }, NINE = ONE - 4 * 3600;
// f.hands(['duet']) → 휴대폰으로 부를 수 있고 연결도 된 비서들. 넘길 후보가 된다.
async function hands(f, roles) {
  await f.phone(roles);
  for (const role of roles) await f.tool(role);
}
async function made(f, roles, more = {}) {
  f.pickle ||= await f.tool('pickle');
  return (await f.pickle('ieum_create', { request_id: crypto.randomUUID(), title: '안내문', source: '1월 20일 14시', roles, ...more })).id;
}
const steps = async (f, ...minutes) => { for (const m of minutes) { f.at(m); await f.cron(); } };
const DOTS = { ...order, order: ['dots', 'muse'] };
const LINE = '이음 자동 배정';
const asked = async (f, more = {}) => (await f.api('/api/pickleplan', { action: 'create', request_id: crypto.randomUUID(), title: '강연 안내문 준비',
  source: '12월 20일 14시 시민회관, 정원 40명. 날짜와 정원은 확인해 주세요.', roles: ['duet', 'muse', 'dots'], ...more })).plan;
const jobOf = (f, plan) => {
  const { job_id: id } = f.sql.prepare('SELECT job_id FROM ieum_plan_request WHERE id=?').get(plan.id);
  return id === null ? null : f.row(id);
};
const rolesOf = (row) => JSON.parse(row.roles);
const off = (f, role, enabled = false) => f.api('/api/roleswitch', { action: 'set', role, enabled });

export { hex, ONE, NINE, order, DOTS, LINE, room, hands, made, steps, asked, jobOf, rolesOf, off };
