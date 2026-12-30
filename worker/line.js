// 잠자는 연결(선). PC 연결 도구가 웹소켓 하나를 걸어 두고 기다리면, 일이 생겼을 때 "일 왔어요" 한 줄만 보낸다.
// - 집 PC는 밖에서 먼저 부를 수 없다. 그래서 PC가 선을 걸고, 서버는 그 선으로 알리기만 한다.
// - 선으로 가는 것은 비서 이름과 시각뿐이다. 업무 내용은 PC가 예전처럼 조회(/api/v1/{role}/poll)로 받는다.
//   예) {"t":"work","roles":{"duet":1798500000}} → PC가 듀엣을 바로 조회 · {"t":"report"} → PC가 곧 상태를 보고하고 명령을 받아 감
// - 선 자리는 소유자마다 하나(Cloudflare Durable Object IeumLine). 잠든 선은 요금 계산에 들어가지 않는다(웹소켓 잠재우기).
// - 선 자리가 없는 설치본(옛 설정·ChatGPT Sites)은 404로 답하고 PC는 예전처럼 정한 간격으로 묻는다.
// - 선이 붙은 PC는 조회에 X-Ieum-Line: 1을 달고, 서버는 그 비서를 PC가 맡았거나 쉬는 동안에만 30분 간격(lineFallback)을 허락한다.
const lineRoles = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
// 선이 붙어 있을 때의 확인 간격(lineFallback)과 그 표시를 믿는 시간(lineTrust)은 실행 방식과 함께 worker/runner.js에 있다.
// 소유자 한 명이 걸 수 있는 선 수(PC 수 한도와 같다)와 PC가 보낼 수 있는 글 길이
const lineLimit = 20;
const lineMessageMax = 1024;
const lineDevice = /^[a-f0-9]{32,64}$/;
// 부를 목록(liveSync) → 비서별 가장 새 요청의 시각. 소유자에게 가는 것과 연결 시험은 뺀다.
function lineWork(queue) {
  const roles = {};
  for (const e of Array.isArray(queue) ? queue : [])
    if (lineRoles.includes(e.role) && Number.isSafeInteger(e.at) && !e.delivery_test) roles[e.role] = Math.max(roles[e.role] || 0, e.at);
  return roles;
}
// 선으로 보낼 수 있는 두 가지 모양만
function lineMessage(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  const keys = Object.keys(m).sort().join();
  if (m.t === 'report' && keys === 't') return { t: 'report' };
  if (m.t !== 'work' || keys !== 'roles,t' || !m.roles || typeof m.roles !== 'object' || Array.isArray(m.roles)) return null;
  const roles = Object.entries(m.roles);
  if (!roles.length || !roles.every(([role, at]) => lineRoles.includes(role) && Number.isSafeInteger(at) && at > 0)) return null;
  return { t: 'work', roles: Object.fromEntries(roles) };
}
const lineStub = (env, owner) => env.LINE.get(env.LINE.idFromName(owner));
// 알림은 덤이다: 선 자리가 없거나 고장 나도 하던 일을 막지 않는다. PC는 다음 조회 때 알게 된다.
async function lineRing(env, owner, message) {
  if (!env?.LINE) return;
  try {
    await lineStub(env, owner).fetch('https://line/ring', { method: 'POST', body: JSON.stringify(message) });
  } catch {
    console.warn('Line ring skipped');
  }
}
// 쉬던 비서가 다시 일하게 됐을 때(실행 방식을 PC로 · 비서 켜기 · 일시정지 해제) PC를 바로 조회하게 한다.
const lineWake = (env, owner, roles = lineRoles) => lineRing(env, owner, { t: 'work', roles: Object.fromEntries(roles.map((r) => [r, stamp()])) });
// 쉬는 비서의 다음 확인까지(초). 정한 때까지 멈춘 협업실은 풀리는 때에 맞춘다. 예) 10분 뒤 풀림 → 605
const lineRest = (until = null) => (until ? Math.min(lineFallback, Math.max(60, until - stamp() + 5)) : lineFallback);
async function deliverLine(env, owner, queue) {
  const roles = lineWork(queue);
  if (Object.keys(roles).length) await lineRing(env, owner, { t: 'work', roles });
}
// GET /api/v1/device/line (웹소켓) · Bearer: 그 소유자의 REST 조회 키(상태 보고와 같은 규칙)
async function lineOpen(env, req) {
  if (req.method !== 'GET') return json({ error: 'GET only' }, 405, { Allow: 'GET' });
  const rejected = () => json({ error: '이 PC의 REST 조회 키를 확인하세요. 협업실에서 다시 연결하세요.' }, 401, { 'WWW-Authenticate': 'Bearer realm="ieum-rest"' });
  const token = /^Bearer (irp_[a-f0-9]{40})$/.exec(req.headers.get('authorization') || '')?.[1];
  if (!token) return rejected();
  const actor = await first(env.DB, `SELECT owner FROM ${restKeys} WHERE digest=? AND used>?`, await hash(token), stamp() - linkIdle);
  if (!actor) return rejected();
  if (!env.LINE) return json({ error: '이 협업실에는 잠자는 연결이 없습니다. 정한 간격으로 조회하세요.' }, 404);
  if ((req.headers.get('upgrade') || '').toLowerCase() !== 'websocket') return json({ error: '웹소켓으로 연결하세요.' }, 426, { Upgrade: 'websocket' });
  const device = req.headers.get('x-ieum-device') || '';
  // 조회 키는 넘기지 않는다. 선 자리는 누구의 선인지(자기 이름)와 어느 PC인지만 안다.
  return lineStub(env, actor.owner).fetch(new Request('https://line/open', { headers: { Upgrade: 'websocket', ...(lineDevice.test(device) ? { 'X-Ieum-Device': device } : {}) } }));
}
// 선 자리. 소유자 한 명의 선들을 붙잡고 있다가 알림을 돌린다. 저장하는 것은 없다.
export class IeumLine {
  constructor(ctx) {
    this.ctx = ctx;
  }
  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === '/ring' && req.method === 'POST') {
      let message = null;
      try {
        message = lineMessage(JSON.parse(await req.text()));
      } catch {
        message = null;
      }
      if (!message) return Response.json({ error: 'bad message' }, { status: 400 });
      return Response.json({ sent: this.send(JSON.stringify(message)) });
    }
    if (path !== '/open') return Response.json({ error: 'not found' }, { status: 404 });
    if ((req.headers.get('upgrade') || '').toLowerCase() !== 'websocket') return Response.json({ error: 'websocket only' }, { status: 426 });
    const device = req.headers.get('x-ieum-device') || '';
    // 한도에 닿으면 새 선을 받지 않는다. 있던 선을 끊어 자리를 내면 PC들이 서로 밀어내며 붙었다 끊겼다 한다.
    // 받지 못한 PC는 정한 간격으로 확인하면서 가끔 다시 걸어 본다. 끊긴 선은 Cloudflare가 목록에서 뺀다.
    if (this.ctx.getWebSockets().length >= lineLimit) return Response.json({ error: 'too many lines' }, { status: 503 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], lineDevice.test(device) ? ['pc:' + device] : []);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }
  send(text) {
    let sent = 0;
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(text);
        sent++;
      } catch {
        this.shut(ws, 1011, 'send failed');
      }
    }
    return sent;
  }
  shut(ws, code, why) {
    try {
      ws.close(code, why);
    } catch {
      // 이미 닫힌 선
    }
  }
  // PC가 보내는 글은 읽지 않는다(살아 있는지는 웹소켓 핑으로 본다). 긴 글을 보내는 선은 닫는다.
  webSocketMessage(ws, message) {
    if ((typeof message === 'string' ? message.length : message?.byteLength || 0) > lineMessageMax) this.shut(ws, 1009, 'too long');
  }
  webSocketClose(ws, code) {
    this.shut(ws, code === 1005 || code === 1006 ? 1000 : code, 'closed');
  }
  webSocketError(ws) {
    this.shut(ws, 1011, 'error');
  }
}
