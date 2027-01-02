// 저절로 올라가면 안 되는 글 시험(content-guard.test.mjs)이 쓰는 도구. 준비하는 방법은 content-stages.test.mjs와 같다. 실제 계정·외부 주소는 쓰지 않는다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { app, metaServer } from './meta-fixture.mjs';
import { ONE, off, room } from './manage-fixture.mjs';
import { account, everyStep, newContent, origin, owner, worker } from './project-fixture.mjs';
const read = (name) => readFileSync(name, 'utf8');
const names = ['contentTeam', 'contentOrderFit', 'contentPainters', 'contentLookers', 'contentWait', 'contentPlanWait', 'contentCheckRead', 'contentHelper'];
const rules = new Function('workers', 'roleNames', 'stamp', read('worker/manager.js') + '\n' + read('worker/content-stages.js') + '\n' + read('worker/content-level.js') + '\nreturn {' + names.join(',') + '};')(
  ['duet', 'muse', 'dots', 'gemini', 'grok'], { duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록' }, () => 1_800_000_000);
const view = (linked, more = {}) => ({ off: [], linked, reach: {}, seen: {}, silent: [], cloud: false, cloud_rests: 0, ...more });
const cloud = { cloud: true, reach: { dots: 'server' } };
const jpeg = (width = 1080, height = 1350, size = 400) => {
  const b = Buffer.alloc(size);
  Buffer.from('ffd8ffe000104a46494600010100000100010000ffc0001108', 'hex').copy(b);
  b.writeUInt16BE(height, 25);
  b.writeUInt16BE(width, 27);
  return b;
};
const about = { about: '동네 빵집. 매일 아침 구운 빵을 소개합니다.', audience: '근처 주민', tone: '다정하고 짧게', avoid: '과장', topics: '소금빵, 식빵' };
const post = '오늘 구운 소금빵을 소개합니다. 가격은 4,500원입니다.';
// 검수가 꼭 답할 수준 줄(worker/content-level.js contentLevelNames)
const level = '\n구체적인 사실 | 일치 | 가격이 있음\n비교나 판단 | 일치 | 다른 빵과 견줌\n바로 해 볼 것 | 일치 | 오늘 들르기\n사진 줄 | 일치 | 글과 같음';
// 글 담당이 글과 함께 내는 사진 줄 n장. 제목 1개와 정보 4개씩
const shotLines = (n, from = 1) => ['하나', '둘', '셋', '넷', '다섯'].slice(0, n).map((x, i) => `사진 | ${i + from} | 소금빵 ${x} / 겉은 바삭 @ 왼쪽 쟁반 / 속은 촉촉 @ 오른쪽 접시 / 소금은 위에 / 가격은 4,500원 @ 계산대 | 창가의 빵집 ${x}`).join('\n');
const pass = '합격\n가격 4,500원 | 일치 | 원문 둘째 줄\n올릴 글만 있음 | 일치 | 안내 문장 없음' + level;
// ed: 2면 끊기지 않고 올리는 앞 판, 3이면 세 단계의 지금 판(worker/content-flow.js) · old: 수준 기준이 생기기 전에 시작한 글(옛 순서 그대로 끝난다) · roles 연결할 비서 · at 게시까지 남은 분(없으면 게시 시각 없음) · mode 승인 방식. 시계는 13:00에서 시작한다.
async function stage(t, { roles = ['duet', 'muse', 'dots'], channels = ['threads'], mode = 'auto', start = ONE, old = false, ed = 1, rule = {} } = {}) {
  const f = room(t, { start }), meta = metaServer(), rest = globalThis.fetch;
  globalThis.fetch = async (url, init) => (/^https:\/\/(api|graph)\./.test(String(url)) ? meta.fetch(url, init) : rest(url, init));
  t.after(() => { globalThis.fetch = rest; });
  f.env.IEUM_EVENTS_KEY = 'ab'.repeat(32);
  await f.ready;
  if (ed > 1) newContent(f.sql, ed);
  const s = { f, meta: meta.state, keys: {} };
  s.key = async (role) => (s.keys[role] ||= (await f.api('/api/key', { role })).key);
  const bearer = async (role) => ({ Authorization: 'Bearer ' + (await s.key(role)) });
  s.as = async (role, tool, args, denied) => f.client(role, '/bridge', tool, await bearer(role))(args, denied);
  s.no = async (role, tool, args, status = 409) => f.denied('/api/v2/tools/' + tool, args, await bearer(role), status);
  for (const role of roles) await s.key(role);
  s.content = (data) => f.api('/api/content', data);
  for (const channel of channels) {
    await s.content({ action: 'account', op: 'client', channel, ...app });
    const p = new URL((await s.content({ action: 'account', op: 'start', channel })).url).searchParams;
    await worker.fetch(new Request(p.get('redirect_uri') + '?state=' + p.get('state') + '&code=good-code', { headers: account(owner) }), f.env);
    const { pages: [page] } = await s.content({ action: 'account', op: 'pages', channel });
    await s.content({ action: 'account', op: 'page', channel, page: page.id });
  }
  await s.content({ action: 'rule', ...about, ...rule, channels, mode });
  s.start = async (more = {}) => {
    const { id } = await s.content({ action: 'start', request_id: crypto.randomUUID(), topic: '소금빵', ...more });
    if (old) f.sql.exec("UPDATE ieum_content SET body=json_remove(body,'$.std')");
    return id;
  };
  s.assign = async (more = {}) => {
    const { plans } = await f.api('/api/pickleplan', { action: 'list' }), plan = plans.findLast((p) => !p.job_id && p.status !== 'cancelled');
    return (await s.as('pickle', 'ieum_create', { plan_id: plan.id, request_id: plan.request_id, title: plan.title, source: plan.source, roles: roles.filter((r) => r !== 'pickle'), ...more })).id;
  };
  // 새 콘텐츠를 시작하고 피클이 나눈다. at 게시까지 남은 분
  s.make = async (at = null, more) => { await s.start(at === null ? {} : { publish_at: f.now() + at * 60 }); return s.assign(more); };
  s.submit = (role, id, text, more = {}) => s.as(role, role === 'pickle' ? 'ieum_finalize' : 'ieum_submit', { id, version: f.flow(id).version, text, ...more });
  // 사진이 있는 글이면 글 담당이 사진 줄(cuts)도 함께 낸다.
  // 모양이 모자라 돌아온 답을 그대로 한 번 더 낸다. 두 번째는 받아들여지고 내 승인으로 간다.
  s.twice = async (role, id, text, more) => { const r = await s.submit(role, id, text, more); return r.again ? s.submit(role, id, text, more) : r; };
  s.write = async (role, id, text = post, cuts = channels.includes('instagram') ? shotLines(1) : null) => { await s.as(role, 'ieum_post', { op: 'upload', id, text }); return s.submit(role, id, text, cuts && !old ? { handoff: cuts } : {}); };
  s.back = (role, id, target, text = '더 짧게') => s.submit(role, id, text, { action: 'return', target });
  s.get = async (role, id) => { const r = await s.as(role, 'ieum_get', { id }); return r.job ?? r; };
  s.todo = async (role) => (await s.as(role, 'ieum_checkin', {})).deliverables ?? [];
  s.cells = (id) => f.sql.prepare("SELECT * FROM ieum_deliverable WHERE job_id=? AND kind='image' ORDER BY position").all(id).map((r) => ({ ...r }));
  s.photoOf = (id) => ({ ...f.sql.prepare("SELECT * FROM ieum_deliverable WHERE job_id=? AND kind='image'").get(id) });
  s.sendPhoto = async (role, id, bytes = jpeg(), n = 1) => worker.fetch(new Request(origin + '/api/v1/files/upload?' + new URLSearchParams({ deliverable: s.cells(id)[n - 1].id, name: 'card.jpg' }), { method: 'POST', headers: await bearer(role), body: bytes }), f.env);
  // PC 연결 도구가 그림을 나르기 전에 묻는 것: 그 비서가 지금 낼 그림 칸
  s.pictures = async (role) => (await worker.fetch(new Request(origin + '/api/v1/files/upload', { headers: await bearer(role) }), f.env)).json();
  s.photo = async (role, id, bytes = jpeg(), n = 1) => {
    const r = await s.sendPhoto(role, id, bytes, n);
    assert.equal(r.status, 200, await r.clone().text());
    return f.sql.prepare('SELECT max(file_id) AS id FROM ieum_file').get().id;
  };
  // 사진을 열어 본 다음 확인을 남긴다.
  s.see = async (role, id, file_id, result = 'ok', text = '창가의 소금빵, 글자 없음') => { await s.as(role, 'ieum_post', { op: 'image', id, file_id }); return s.as(role, 'ieum_post', { op: 'look', id, file_id, result, text }); };
  // 내가 업무 화면에서 그 칸에 사진을 올린다.
  s.ownCell = async (id, n = 1, bytes = jpeg(1080, 1350, 500), status = 200) => {
    const r = await worker.fetch(new Request(origin + '/api/v1/files/upload?' + new URLSearchParams({ deliverable: s.cells(id)[n - 1].id, name: 'mine.jpg' }), { method: 'POST', headers: { Origin: origin, ...account(owner) }, body: bytes }), f.env);
    assert.equal(r.status, status, await r.clone().text());
    return r.text();
  };
  s.overview = () => s.content({ action: 'overview' });
  // 글에 붙은 사진의 파일 번호를 순서대로(내가 화면에서 넣은 사진은 null)
  s.shown = () => f.sql.prepare('SELECT file_id FROM ieum_post_image ORDER BY position').all().map((x) => x.file_id);
  s.row = () => ({ ...f.sql.prepare('SELECT * FROM ieum_post ORDER BY id DESC').get() });
  s.body = () => JSON.parse(f.sql.prepare('SELECT body FROM ieum_content ORDER BY id DESC').get().body);
  // 지금 부르고 있는 콘텐츠 사진 요청: [비서, ref]
  s.asked = () => f.sql.prepare("SELECT role,ref FROM ieum_attention WHERE scope='job' AND kind='job' AND done IS NULL AND ref IS NOT NULL ORDER BY role").all().map((r) => [r.role, r.ref]);
  // 분마다가 아니라 5분 점검처럼 지나간다.
  s.wait = async (minutes) => { for (let left = minutes; left > 0; left -= 5) { f.go(Math.min(5, left)); await f.cron(); } };
  return s;
}

const NIGHT = ONE - 4 * 3600 - 86400; // 전날 09:00
// 매일 09시 게시분을 전날 09시에 시작해, 검수까지 끝낸 글. at 분: 0 = 전날 09시, 1440 = 게시 시각
async function checked(t, { answer = pass, more = {}, repeat = null, write = null } = {}) {
  const s = await stage(t, { start: NIGHT, ...more }), id = await s.make(24 * 60), { f } = s, { team } = f.flow(id);
  if (repeat) await s.content({ action: 'rule', ...about, channels: more.channels ?? ['threads'], mode: 'auto', repeat });
  if (team.plan !== team.write) await s.submit(team.plan, id, '기획');
  await (write ?? (() => s.write(team.write, id)))(s, id);
  if (answer) await s.twice(team.check, id, answer);
  return { s, id, f };
}
const every = { days: [0, 1, 2, 3, 4, 5, 6], time: '09:00', lead: 24 };
const at = async (s, minutes) => { s.f.at(minutes); await s.f.cron(); };
// 내가 자료실에 올린 사진
async function ownPhoto(s, id, bytes = jpeg()) {
  const files = (data) => s.f.api('/api/files', data);
  const { upload_id } = await files({ op: 'begin', id, name: 'mine.jpg', size: bytes.length, roles: ['duet', 'muse'], kind: 'source' });
  await files({ op: 'chunk', upload_id, index: 0, data: bytes.toString('base64') });
  await files({ op: 'finish', upload_id });
  return { file_id: s.f.sql.prepare("SELECT max(file_id) AS id FROM ieum_file WHERE kind='source'").get().id };
}
const posted = (s) => s.meta.posts.map((x) => x.text);
// 1.36.0에서 시작해 피클이 보고했고, 그 버전이 예약까지 해 둔 옛 방식의 글(v·담당표·지문이 없음). 게시는 1440분
async function oldReported(t, { channels = ['threads'], note = null, photo = false } = {}) {
  const s = await stage(t, { start: NIGHT, channels }), { f } = s, plain = () => f.sql.exec("UPDATE ieum_content SET body=json_remove(body,'$.v','$.seal','$.told')");
  await s.start({ publish_at: f.now() + 24 * 3600 });
  plain();
  const id = await s.assign({ order: ['dots', 'duet', 'muse'] });
  for (const r of ['dots', 'duet']) await s.submit(r, id, r + ' 결과', { handoff: r + ' 요약' });
  const file = photo ? await s.photo('dots', id) : null;
  await s.as('muse', 'ieum_post', { op: 'upload', id, text: post, ...(note ? { note } : {}) });
  await s.submit('muse', id, post);
  await s.as('pickle', 'ieum_post', { op: 'get', id });
  await s.submit('pickle', id, '확인했습니다');
  await f.cron();
  plain();
  assert.deepEqual([s.row().status, s.row().approved_by, f.flow(id).team], ['scheduled', 'pickle', undefined]);
  return { s, id, f, file };
}

// 사진 세 장짜리 기획과 n장짜리 기획
const cuts3 = '기획: 소금빵 소개\n사진 | 1 | 오늘의 소금빵 | 나무 쟁반 위 소금빵 3개\n사진 | 2 | 없음 | 자른 단면\n사진 | 3 | 매일 아침 9시 | 가게 창가';
const cutList = (n) => '기획\n' + Array.from({ length: n }, (_, i) => `사진 | ${i + 1} | 글 ${i + 1} | 장면 ${i + 1}`).join('\n');

export { level, cuts3, cutList, account, ONE, NIGHT, off, room, everyStep, owner, origin, worker, rules, view, cloud, jpeg, about, post, pass, shotLines, stage, checked, every, at, ownPhoto, posted, oldReported, app, metaServer };
