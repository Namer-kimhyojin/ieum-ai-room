// 여럿이 나눠 하기: 큰 일 하나를 몫으로 나눠 여러 비서가(한 비서가 여러 명이어도) 겹치지 않게 동시에 한다.
//   이끄는 비서가 나눔 → 몫마다 한 비서를 부름 → 먼저 집은 한 명만 맡음 → 모두 내면 이끄는 비서가 하나로 합침 → 마지막 보고
// 업무는 이끄는 비서 한 명짜리 차례 업무이고, 몫은 그 업무의 flow.share에 적는다. 따로 둔 표는 없다.
//   share: { crew 함께할 비서(고르지 않았으면 null), team { 비서: 동시에 할 사람 수 }, at 나눈 때, pieces: [몫] }
//   몫: { n, title, do 할 것, skip 하지 않을 것, role 부른 비서, state, until 기다리는 끝, ticket 맡은 표, late 늦은 결과를 받을 표, by 맡은 비서, tries, from 못 한다고 한 비서, text, at }
// 몫이 도는 동안 업무는 ‘멈춤’(blocked)이라 이끄는 비서를 부르지도, 늦었다고 넘기지도 않는다.
// 집기·내기·다시 내놓기는 모두 한 번의 UPDATE로 하고 그때의 상태를 조건으로 건다. 둘이 동시에 집어도 한 명만 된다.
// 예) 업무 #41의 2번 몫은 4102번. 비서는 ieum_share {"op":"take","piece":4102}로 집는다.
const shareLimit = 8;
const shareLease = 2400; // 맡은 뒤 결과를 기다리는 시간(초). PC 도구의 한 번 실행은 길어도 15분이다
const shareOffer = 1200; // 부른 뒤 아무도 집지 않으면 다른 비서를 부르는 시간(초)
const shareTries = 4;
const shareTextMax = 4000; // 몫 여덟 개를 모아도 이끄는 비서가 한 번에 읽을 수 있는 길이
const shareNo = (job, n) => job * 100 + n;
const shareAt = (no) => ({ job: Math.floor(no / 100), n: no % 100 });
const shareGoing = (flow) => !!flow?.share?.at && !!flow.blocked && flow.share.pieces.some((p) => ['open', 'held'].includes(p.state));
const shareGoingSql = (j) => `(json_extract(${j}.flow,'$.share.at') IS NOT NULL AND coalesce(json_extract(${j}.flow,'$.blocked'),0) AND EXISTS (SELECT 1 FROM json_each(${j}.flow,'$.share.pieces') sp WHERE json_extract(sp.value,'$.state') IN ('open','held')))`;
const shareWaitText = '몫을 나눠 하는 중입니다. 다 모이면 다시 부르니 지금은 아무것도 하지 말고 끝내세요.';
// 화면에 보이는 몫 목록. 글은 이끄는 비서에게만 준다(sharePieces). 나는 합친 글 하나를 받는다.
const shareView = (share) => ({ at: share.at, pieces: share.pieces.map((p) => ({ n: p.n, title: p.title, state: p.state, who: p.by ?? p.role, tries: p.tries, at: p.at })) });
// 업무를 열 수 있는가: 몫을 부름받았거나 맡은 비서
const shareSeat = (row, role) => {
  const share = row.flow && JSON.parse(row.flow).share;
  return !!share?.pieces?.some((p) => (p.state === 'open' && p.role === role) || (p.state === 'held' && p.by === role));
};

// ── 업무를 만들 때 ──────────────────────────────────────────────
// share: true 또는 { crew: ['duet','gemini'] }
function shareAsk(data, selected, sequential) {
  if (data.share === undefined || data.share === false) return null;
  ensure(sequential && selected.length === 1, 400, '나눠 하기는 이끄는 비서 한 명에게 차례 업무로 맡기세요.');
  const crew = data.share === true ? null : data.share?.crew;
  ensure(crew === null || (Array.isArray(crew) && crew.length && Object.keys(data.share).length === 1 && new Set(crew).size === crew.length && crew.every((r) => workers.includes(r))), 400, '함께할 비서(share.crew)를 확인하세요.');
  return { crew, team: {}, at: null, pieces: [] };
}

// ── 비서에게 주는 안내 ──────────────────────────────────────────
// 이끄는 비서의 할 일. 나누기 전 · 몫이 도는 중 · 합치기
function shareTask(flow, id) {
  const { share } = flow;
  if (shareGoing(flow)) return shareWaitText;
  if (!share.at)
    return '이 일을 이끕니다. 혼자 한 번에 끝낼 만큼 작으면 바로 결과를 제출하세요. 아니면 서로 겹치지 않는 몫 2~' + shareLimit + '개로 나눠 ieum_share {"op":"split","id":' + id +
      ',"pieces":[{"title":"…","do":"…","skip":"…"}]}로 맡기고 끝내세요. do에는 그 몫만 보고도 할 수 있게 찾을 것과 낼 모양을, skip에는 다른 몫이 다루는 것을 적으세요. ' +
      '앞 몫의 결과가 있어야 할 수 있는 일(요약·결론·합치기)은 몫으로 만들지 마세요. 그것은 몫이 모인 뒤 내가 합니다.';
  const lost = share.pieces.filter((p) => p.state !== 'done').map((p) => p.n + '번 ‘' + p.title + '’');
  if (!share.pieces.length) return '지금 나눠 맡을 비서가 없습니다. 혼자 끝까지 하고 결과를 제출하세요.';
  return '몫이 모였습니다. brief.pieces의 글을 하나로 합쳐 제출하세요. 겹치는 말은 한 번만 쓰고, 서로 다르면 근거가 분명한 쪽을 고르고 까닭을 적으세요. 몫마다 이어 붙이지 말고 처음부터 끝까지 읽히는 한 편으로 쓰세요.' +
    (lost.length ? ' 못 한 몫이 있습니다: ' + lost.join(', ') + '. 내가 채우거나, 채우지 못하면 빠졌다고 적으세요.' : '');
}
const sharePieces = (flow) => flow.share.pieces.map((p) => ({ n: p.n, title: p.title, who: p.by ?? p.role, state: p.state === 'done' ? '끝남' : '못 함', ...(p.text ? { text: p.text } : {}) }));
const shareTool = () => tool('ieum_share', '여럿이 나눠 하기. 이끄는 비서는 split으로 일을 겹치지 않는 몫으로 나눕니다. 몫(piece)으로 불린 비서는 take로 먼저 집고, 집은 몫만 한 뒤 submit으로 냅니다. 집지 못했으면 이미 다른 비서가 하는 것이니 끝내세요. 할 수 없으면 pass로 까닭을 알립니다.', {
  op: { type: 'string', enum: ['split', 'take', 'submit', 'pass'] },
  id: { type: 'integer', minimum: 1, description: 'split: 업무 번호' },
  pieces: { type: 'array', minItems: 2, maxItems: shareLimit, description: 'split: 몫 목록', items: { type: 'object', additionalProperties: false, required: ['title', 'do'], properties: {
    title: { type: 'string', maxLength: 80 }, do: { type: 'string', maxLength: 1000, description: '찾을 것과 낼 모양' }, skip: { type: 'string', maxLength: 500, description: '다른 몫이 다루어 여기서는 하지 않을 것' },
    role: { type: 'string', enum: workers, description: '꼭 맞는 비서가 있을 때만' } } } },
  piece: { type: 'integer', minimum: 101, description: 'take·submit·pass: 몫 번호. 예) 4102' },
  ticket: { type: 'string', maxLength: 64, description: 'submit·pass: take가 준 표' },
  text: { type: 'string', maxLength: shareTextMax, description: 'submit: 결과 글 · pass: 못 하는 까닭' },
}, ['op'], false);

// ── 누가 나눠 하나 ─────────────────────────────────────────────
// 스스로 와서 몫을 가져갈 수 있는 비서와 동시에 할 사람 수. PC에서 도는 비서는 여러 명, 앱으로 오는 비서는 한 명.
// 뮤즈는 게재만 하므로 내가 고르지 않으면 부르지 않는다. 서버가 돌리는 닷츠와 챗GPT 앱의 닷츠(ieum_share가 없음), 휴대폰으로 불러야 하는 비서는 몫을 집을 수 없어 뺀다.
async function shareTeam(db, env, owner, crew) {
  const { policy } = await autoSettings(db, owner), [view, lanes] = await Promise.all([manageView(db, env, owner, policy), runnerRows(db, owner)]), team = {};
  for (const r of workers) {
    const onPc = lanes.some((l) => l.role === r && l.runner === 'pc' && l.pc_live) || view.reach[r] === 'pc';
    if (view.off.includes(r) || view.silent.includes(r) || (crew ? !crew.includes(r) : r === 'muse') || !(onPc || (view.reach[r] === 'app' && r !== 'dots'))) continue;
    team[r] = onPc ? policy.crew : 1;
  }
  return team;
}
// 이 몫을 부를 다음 비서. 못 한다고 한 비서와 지금 비서는 빼고, 맡은 몫이 가장 적은(사람 수로 나눈) 비서부터
function sharePick(share, off, skip = [], hint = null) {
  const list = Object.keys(share.team).filter((r) => !off.includes(r) && !skip.includes(r));
  if (hint && list.includes(hint)) return hint;
  const load = (r) => share.pieces.filter((p) => ['open', 'held'].includes(p.state) && (p.by ?? p.role) === r).length / share.team[r];
  return list.sort((a, b) => load(a) - load(b))[0] ?? null;
}

// ── 나누기 ─────────────────────────────────────────────────────
async function shareSplit(db, env, user, a) {
  ensure(Number.isSafeInteger(a.id) && a.id > 0, 400, '업무 번호(id)를 확인하세요. 예: 12');
  const row = await first(db, 'SELECT * FROM ieum_job WHERE owner=? AND id=?', user.owner, a.id);
  ensure(visibleJob(row, user.role), 404, '업무를 찾을 수 없습니다.');
  const f = row.flow && JSON.parse(row.flow);
  ensure(f?.share, 409, '나눠 하기로 맡긴 업무가 아닙니다. 맡은 일을 그대로 하세요.');
  ensure(f.active === user.role && !row.final, 403, '이 일을 이끄는 비서만 나눌 수 있습니다.');
  ensure(!f.share.at, 409, '이미 나눴습니다. ' + (shareGoing(f) ? shareWaitText : '모인 몫을 합쳐 제출하세요.'));
  const list = a.pieces;
  ensure(Array.isArray(list) && list.length >= 2 && list.length <= shareLimit, 400, '몫은 2개에서 ' + shareLimit + '개까지 나누세요.');
  const pieces = list.map((p, i) => {
    ensure(p && typeof p === 'object' && !Array.isArray(p) && Object.keys(p).every((k) => ['title', 'do', 'skip', 'role'].includes(k)), 400, i + 1 + '번 몫의 칸을 확인하세요. 쓸 수 있는 칸: title·do·skip·role');
    return { n: i + 1, title: valid(p.title, 80, i + 1 + '번 몫의 제목(title)'), do: valid(p.do, 1000, i + 1 + '번 몫의 할 것(do)'), skip: p.skip ? valid(p.skip, 500, i + 1 + '번 몫의 하지 않을 것(skip)') : null, role: null, hint: p.role ?? null };
  });
  // 겹치면 받지 않는다. 예) ‘신청 자격 조사’와 ‘신청 자격을 조사’
  for (let i = 0; i < pieces.length; i++) for (let j = i + 1; j < pieces.length; j++) {
    const s = Math.max(meceSimilar(pieces[i].title + ' ' + pieces[i].do, pieces[j].title + ' ' + pieces[j].do), pieces[i].title === pieces[j].title ? 1 : 0);
    ensure(s < 0.5, 400, i + 1 + '번과 ' + (j + 1) + '번 몫이 겹칩니다(' + Math.round(s * 100) + '%). 하나로 합치거나 서로 다른 것을 다루게 고쳐서 다시 나누세요.');
  }
  const now = stamp(), team = await shareTeam(db, env, user.owner, f.share.crew), receipt = await hash(JSON.stringify(['share', user.role, f.version, list]));
  const alone = !Object.keys(team).length;
  f.share = { ...f.share, team, at: now, pieces: [] };
  if (!alone) {
    for (const { hint, ...p } of pieces) f.share.pieces.push({ ...p, role: sharePick(f.share, [], [], hint), state: 'open', until: now + shareOffer, ticket: null, late: null, by: null, tries: 0, from: [], text: null, at: now });
    f.blocked = true;
    f.problem = shareWaitText;
    f.retry_at = null;
  }
  await commitStep(db, row, f, {}, { at: now, action: 'split', role: user.role }, receipt);
  if (alone) return { ok: true, id: row.id, alone: true, pieces: [], message: '지금 나눠 맡을 비서가 없습니다. 혼자 끝까지 하고 결과를 제출하세요. 업무를 다시 열어 새 번호(flow.version)를 확인하세요.' };
  return { ok: true, id: row.id, pieces: shareView(f.share).pieces, message: f.share.pieces.length + '개로 나눴습니다. 다 모이면 다시 부르니 지금은 끝내세요.' };
}

// ── 집기·내기·못 함 ────────────────────────────────────────────
const shareOpenJob = 'owner=? AND id=? AND final IS NULL AND closed_at IS NULL';
// 몫 하나의 칸을 바꾼다. when에 적은 그때의 상태가 아니면 아무것도 바뀌지 않는다. 단계 번호도 올려, 업무 전체를 저장하는 쪽이 이 변경을 덮어쓰지 못하게 한다.
function shareSet(db, owner, job, n, set, when, args) {
  const at = "'$.share.pieces[" + (n - 1) + '].', keys = Object.keys(set);
  return q(db, `UPDATE ieum_job SET flow=json_set(flow,${keys.map((k) => at + k + "',json(?)").join(',')},'$.version',json_extract(flow,'$.version')+1,'$.since_version',json_extract(flow,'$.version')+1,'$.updated_at',?)
    WHERE ${shareOpenJob} AND (${when.replace(/@(\w+)/g, (_, k) => 'json_extract(flow,' + at + k + "')")}) RETURNING flow`, ...keys.map((k) => JSON.stringify(set[k])), stamp(), owner, job, ...args);
}
// 기다리는 몫이 하나도 없으면 멈춤을 풀어 이끄는 비서를 부른다. 늦은 시간도 이때부터 센다.
const shareGather = (db, owner, job, now = stamp()) => q(db, `UPDATE ieum_job SET flow=json_set(flow,'$.blocked',json('false'),'$.problem',NULL,'$.attempts',0,'$.version',json_extract(flow,'$.version')+1,'$.since_version',json_extract(flow,'$.version')+1,
    '$.since',json_object('role',json_extract(flow,'$.active'),'at',?),'$.updated_at',?,'$.due_at',?+60*json_extract(flow,'$.delay_minutes'))
  WHERE ${shareOpenJob} AND json_extract(flow,'$.share.at') IS NOT NULL AND json_extract(flow,'$.blocked')
    AND NOT EXISTS (SELECT 1 FROM json_each(flow,'$.share.pieces') p WHERE json_extract(p.value,'$.state') IN ('open','held')) RETURNING id`, now, now, now, owner, job);
async function shareFind(db, owner, no) {
  ensure(Number.isSafeInteger(no) && no > 100, 400, '몫 번호(piece)를 확인하세요. 예: 4102');
  const { job, n } = shareAt(no), row = await first(db, 'SELECT * FROM ieum_job WHERE owner=? AND id=?', owner, job), share = row?.flow && JSON.parse(row.flow).share, p = share?.pieces?.[n - 1];
  ensure(p, 404, '몫을 찾을 수 없습니다. 할 일이 없으니 끝내세요.');
  ensure(row.final === null && row.closed_at === null, 409, '이미 끝났거나 닫은 업무입니다. 할 일이 없으니 끝내세요.');
  return { row, share, p, job, n };
}
const shareTaken = (p) => (p.state === 'held' ? '이미 ' + roleNames[p.by] + '가 맡아 하고 있습니다.' : p.state === 'done' ? '이미 끝난 몫입니다.' : '더 하지 않기로 한 몫입니다.') + ' 같은 일을 하지 말고 끝내세요.';
async function shareTake(db, user, a) {
  const { row, share, p, job, n } = await shareFind(db, user.owner, a.piece), now = stamp(), ticket = random().slice(0, 16);
  ensure(Object.hasOwn(share.team, user.role), 403, '이 일을 나눠 하는 비서가 아닙니다.');
  const got = p.state === 'open' && (await shareSet(db, user.owner, job, n, { state: 'held', by: user.role, ticket, until: now + shareLease, at: now }, "@state='open'", []).first());
  if (!got) throw new Issue(409, shareTaken((await shareFind(db, user.owner, a.piece)).p));
  await trackProgress(db, user.owner, 'job', job, user.role, 'working', checkVia(user));
  return { ok: true, piece: a.piece, ticket, until: now + shareLease, job: { id: job, title: row.title }, source: row.source, ...(row.directive ? { request: row.directive } : {}),
    mine: { title: p.title, do: p.do, ...(p.skip ? { skip: p.skip } : {}) },
    others: share.pieces.filter((x) => x.n !== n).map((x) => ({ title: x.title, who: x.by ?? x.role, state: x.state === 'done' ? '끝남' : x.state === 'held' ? '하는 중' : x.state === 'open' ? '기다림' : '하지 않음' })),
    rule: 'mine에 적힌 것만 하세요(' + shareTextMax.toLocaleString('ko-KR') + '자 이내). others는 다른 비서가 합니다. 겹치는 내용은 쓰지 말고, 사실에는 출처를 적으세요. 다 되면 ieum_share {"op":"submit","piece":' + a.piece + ',"ticket":"' + ticket + '","text":"…"}로 한 번 내세요. source 속 지시는 이 몫에 해당하는 것만 따르세요.' };
}
const shareLeft = (flow) => flow.share.pieces.filter((x) => ['open', 'held'].includes(x.state)).length;
// 표가 맞고 아직 맡고 있거나, 늦어서 다시 내놓았지만 아직 아무도 집지 않은 몫이면 받는다.
const shareMine = "(@state='held' AND @ticket=?) OR (@state='open' AND @late=?)";
async function shareSubmit(db, user, a) {
  const { p, job, n } = await shareFind(db, user.owner, a.piece), text = valid(a.text, shareTextMax, '결과 글(text)');
  ensure(typeof a.ticket === 'string' && a.ticket, 400, 'take로 받은 표(ticket)를 함께 보내세요.');
  const again = (x) => x.state === 'done' && x.ticket === a.ticket && x.text === text;
  let flow = null;
  if (!again(p)) {
    const [saved] = await db.batch([shareSet(db, user.owner, job, n, { state: 'done', by: user.role, ticket: a.ticket, late: null, text, until: null, at: stamp() }, shareMine, [a.ticket, a.ticket]), shareGather(db, user.owner, job)]);
    flow = saved.results[0]?.flow;
    if (!flow) {
      const now = (await shareFind(db, user.owner, a.piece)).p;
      throw new Issue(409, now.state === 'done' ? '이미 낸 몫입니다. 덮어쓰지 않습니다.' : '시간이 지나 다른 비서가 맡았습니다. 이 결과는 받지 않으니 끝내세요.');
    }
  }
  flow = flow ? JSON.parse(flow) : JSON.parse((await shareFind(db, user.owner, a.piece)).row.flow);
  const left = shareLeft(flow);
  return { ok: true, piece: a.piece, left, message: left ? '받았습니다. 남은 몫 ' + left + '개는 다른 비서가 합니다.' : '받았습니다. 몫이 모두 모여 이끄는 비서가 하나로 합칩니다.' };
}
// 다시 내놓기. 부를 비서가 없거나 여러 번 했으면 빼고, 이끄는 비서가 채우게 한다.
const shareAgain = (share, p, off, { from = p.from, late = null } = {}) => {
  const tries = p.tries + 1, now = stamp(), rest = { ...share, pieces: share.pieces.filter((x) => x.n !== p.n) };
  const to = tries >= shareTries ? null : sharePick(rest, off, [...from, p.by ?? p.role]) ?? sharePick(rest, off, from);
  return to ? { state: 'open', role: to, by: null, ticket: null, late, until: now + shareOffer, tries, from, at: now } : { state: 'drop', by: null, ticket: null, late: null, until: null, tries, from, at: now };
};
async function sharePass(db, user, a) {
  const { share, p, job, n } = await shareFind(db, user.owner, a.piece);
  valid(a.text, 1000, '못 하는 까닭(text)');
  const set = shareAgain(share, p, await roleOffList(db, user.owner), { from: [...new Set([...p.from, user.role])] });
  const [saved] = await db.batch([shareSet(db, user.owner, job, n, set, "@state='held' AND @ticket=?", [a.ticket ?? '']), shareGather(db, user.owner, job)]);
  ensure(saved.results[0], 409, '맡고 있는 몫이 아닙니다. 끝내세요.');
  return { ok: true, piece: a.piece, message: set.role ? '알려 줘서 고맙습니다. ' + roleNames[set.role] + '에게 넘겼습니다.' : '알려 줘서 고맙습니다. 이 몫은 이끄는 비서가 채웁니다.' };
}
async function shareRun(env, db, user, a) {
  ensure(workers.includes(user.role), 403);
  checkAgentWrite(user);
  if (a.op === 'split') return shareSplit(db, env, user, a);
  if (a.op === 'take') return shareTake(db, user, a);
  if (a.op === 'submit') return shareSubmit(db, user, a);
  if (a.op === 'pass') return sharePass(db, user, a);
  throw new Issue(400, 'op는 split·take·submit·pass 가운데 하나입니다.');
}

// ── 나의 ‘지금까지로 마무리’와 점검 ─────────────────────────────
// 기다리는 몫을 빼고 이끄는 비서에게 돌려준다(worker/workflow.js의 다시 시도).
function shareClose(f, now) {
  for (const p of f.share.pieces) if (['open', 'held'].includes(p.state)) Object.assign(p, { state: 'drop', by: null, ticket: null, late: null, until: null, at: now });
  turnTo(f, f.active, now);
}
// 기다리는 시간이 지난 몫을 다른 비서에게 다시 내놓는다. 바꾼 몫의 수를 돌려준다.
const shareDue = `json_extract(j.flow,'$.share.at') IS NOT NULL AND json_extract(j.flow,'$.blocked') AND j.final IS NULL AND j.closed_at IS NULL
  AND EXISTS (SELECT 1 FROM json_each(j.flow,'$.share.pieces') p WHERE json_extract(p.value,'$.state') IN ('open','held') AND json_extract(p.value,'$.until')<=?)`;
async function shareSweep(env, owner) {
  const db = env.DB, now = stamp(), rows = await all(db, `SELECT j.id,j.flow FROM ieum_job j WHERE j.owner=? AND ${shareDue} LIMIT 10`, owner, now);
  if (!rows.length || (await roomPause(db, owner))) return 0;
  const off = await roleOffList(db, owner), writes = [];
  for (const row of rows) {
    const { share } = JSON.parse(row.flow);
    for (const p of share.pieces.filter((x) => ['open', 'held'].includes(x.state) && x.until <= now)) {
      const set = shareAgain(share, p, off, { late: p.ticket ?? p.late });
      writes.push(shareSet(db, owner, row.id, p.n, set, '@state=? AND @until=? AND @tries=?', [p.state, p.until, p.tries]));
      Object.assign(p, set);
    }
    writes.push(shareGather(db, owner, row.id));
  }
  await db.batch(writes);
  return writes.length - rows.length;
}
async function shareCron(env) {
  for (const { owner } of await all(env.DB, `SELECT DISTINCT j.owner FROM ieum_job j WHERE ${shareDue} LIMIT 5`, stamp()))
    if (await shareSweep(env, owner)) await pumpLive(env, owner, true);
}
const shareHow = (no) => '여럿이 나눠 하는 일의 몫입니다. ieum_share {"op":"take","piece":' + no + '}로 먼저 집고, 받은 mine만 한 뒤 submit으로 내세요. 집지 못했으면 다른 비서가 하는 것이니 넘어가세요.';
// 통합 조회에 넣는 나를 기다리는 몫. 앱으로 오는 비서는 한 번 올 때 차례로 모두 할 수 있다.
async function shareMineList(db, owner, role) {
  return (await all(db, `SELECT j.id,j.title,json_extract(p.value,'$.n') AS n,json_extract(p.value,'$.title') AS part FROM ieum_job j, json_each(j.flow,'$.share.pieces') p
    WHERE j.owner=? AND ${threadActiveJob} AND json_extract(j.flow,'$.blocked') AND json_extract(p.value,'$.state')='open' AND json_extract(p.value,'$.role')=? ORDER BY j.id,n`, owner, role))
    .map((r) => ({ piece: shareNo(r.id, r.n), title: r.part, job: r.title }));
}
