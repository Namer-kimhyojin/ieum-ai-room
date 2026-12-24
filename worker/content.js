// 콘텐츠 발행. 피클이 나눠 맡기고 → 비서들이 조사·기획하고 → 뮤즈가 글과 사진을 올리면(ieum_post)
// → 피클 확인 → 내 승인 → 이음 서버가 정한 시각에 한 번만 게시한다. 비서는 외부에 직접 올리지 않는다.
// 표 이름  ieum_content 만들고 있는 콘텐츠 · ieum_post 올릴 글(발행안) · ieum_post_target 올릴 곳마다 한 줄
// 발행안 상태  uploaded 피클 확인 전 → review 내 승인 대기 → scheduled 게시 예약 → done 게시함 | failed 못 올림 | cancelled 취소
// 올릴 곳 상태  wait → working → done | failed 고쳐서 다시 | check 올라갔는지 사람이 확인
const contentLimits = {
  instagram: { text: 2200, min: 1, images: 10, bytes: 8 * 1024 * 1024, mimes: ['image/jpeg'], ratio: [0.8, 1.91],
    hint: '사진 1~10장(꼭 필요 · jpg · 세로 4:5부터 가로 1.91:1까지), 글 2,200자 이하, 해시태그 30개 이하' },
  threads: { text: 500, min: 0, images: 10, bytes: 8 * 1024 * 1024, mimes: ['image/jpeg', 'image/png'],
    hint: '글 500자 이하, 링크 5개 이하, 사진은 없어도 됨' },
  facebook: { text: 5000, min: 0, images: 10, bytes: 4 * 1024 * 1024, mimes: ['image/jpeg', 'image/png'],
    hint: '글 5,000자 이하, 사진은 없어도 됨(한 장 4MB 이하)' },
};
const contentTextMax = 5000;
const contentDay = 86400;
// 한 곳이라도 올리는 중이거나 이미 올렸는가. 멈추기·버리기는 바꾸는 문장 안에서 한 번 더 본다(게시 점검과 같은 순간에 겹칠 때).
const contentBusy = "SELECT 1 FROM ieum_post_target WHERE post_id=ieum_post.id AND (status IN ('working','done','check') OR container LIKE 'sent:%')";
const contentKst = (t) => new Date(t * 1000).toLocaleString('ko-KR',
  { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const contentNames = (list) => list.map((c) => socialKinds[c].name).join('·');
// 새 표(0050)를 아직 만들지 않은 협업실에서도 업무와 토론은 그대로 돌아가야 한다.
async function contentSafe(work, none) {
  try {
    return await work();
  } catch (e) {
    if (/no such table/i.test(String(e?.message))) return none;
    throw e;
  }
}

// ── 글과 사진 검사 ───────────────────────────────────────────
// 쓰레드는 그림 글자(이모지)를 바이트 수로 센다. 예: 😀 = 4자
const contentCount = (channel, text) =>
  channel === 'threads'
    ? [...text].reduce((n, c) => n + (/\p{Extended_Pictographic}/u.test(c) ? new TextEncoder().encode(c).length : 1), 0)
    : [...text].length;
const contentTextOf = (texts, channel) => String(texts[channel] ?? texts.all ?? '').trim();
// problems: 사람이 고칠 것 · convert: 화면이 알아서 바꿀 수 있는 사진(형식·비율·크기)
function contentCheck(channel, text, images) {
  const limit = contentLimits[channel], problems = [];
  if (!text && !images.length) problems.push('글이나 사진이 필요합니다.');
  const n = contentCount(channel, text);
  if (n > limit.text) problems.push('글이 ' + n.toLocaleString('ko-KR') + '자입니다. ' + limit.text.toLocaleString('ko-KR') + '자 이하로 줄이세요.');
  if (images.length < limit.min) problems.push('사진이 한 장은 있어야 합니다.');
  if (images.length > limit.images) problems.push('사진은 ' + limit.images + '장까지 올릴 수 있습니다.');
  if (channel === 'instagram') {
    if ((text.match(/#[\p{L}\p{N}_]+/gu) || []).length > 30) problems.push('해시태그는 30개까지 쓸 수 있습니다.');
    if ((text.match(/(?<![\w.@])@[\w.]+/g) || []).length > 20) problems.push('@ 언급은 20개까지 쓸 수 있습니다.');
  }
  if (channel === 'threads' && (text.match(/https?:\/\/\S+/gi) || []).length > 5) problems.push('링크는 5개까지 쓸 수 있습니다.');
  const convert = images.some((x) => !limit.mimes.includes(x.mime) || x.size > limit.bytes ||
    (limit.ratio && (x.width / x.height < limit.ratio[0] - 0.005 || x.width / x.height > limit.ratio[1] + 0.005)));
  return { problems, convert };
}
// 사진의 종류와 크기를 앞부분만 읽어 알아낸다. 사진이 아니면 null.
function contentImageInfo(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ok = (mime, width, height) => (width > 0 && height > 0 ? { mime, width, height } : null);
  try {
    if (libraryImageMatch('image/png', bytes)) return ok('image/png', v.getUint32(16), v.getUint32(20));
    if (libraryImageMatch('image/gif', bytes)) return ok('image/gif', v.getUint16(6, true), v.getUint16(8, true));
    if (libraryImageMatch('image/webp', bytes)) {
      const kind = String.fromCharCode(...bytes.slice(12, 16)), at = (i) => v.getUint8(i);
      if (kind === 'VP8 ') return ok('image/webp', v.getUint16(26, true) & 16383, v.getUint16(28, true) & 16383);
      if (kind === 'VP8L') {
        const b = v.getUint32(21, true);
        return ok('image/webp', (b & 16383) + 1, ((b >>> 14) & 16383) + 1);
      }
      if (kind === 'VP8X') return ok('image/webp', (at(24) | (at(25) << 8) | (at(26) << 16)) + 1, (at(27) | (at(28) << 8) | (at(29) << 16)) + 1);
      return null;
    }
    if (!libraryImageMatch('image/jpeg', bytes)) return null;
    for (let i = 2; i < bytes.length - 9; ) {
      if (bytes[i] !== 255) return null;
      const mark = bytes[i + 1];
      if (mark === 255) { i++; continue; }
      if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return ok('image/jpeg', v.getUint16(i + 7), v.getUint16(i + 5));
      i += 2 + v.getUint16(i + 2);
    }
  } catch {}
  return null;
}

// ── 설정(계정 소개·말투·올릴 곳·반복) ─────────────────────────
const contentChannels = (list) => {
  ensure(Array.isArray(list) && list.length && new Set(list).size === list.length && list.every((c) => socialChannels.includes(c)), 400,
    '올릴 곳을 하나 이상 고르세요.');
  return socialChannels.filter((c) => list.includes(c));
};
const contentLine = (value, max, label) => {
  const s = value === undefined || value === null ? '' : value;
  ensure(typeof s === 'string' && [...s.trim()].length <= max && !s.includes('\0'), 400, label + '은(는) ' + max.toLocaleString('ko-KR') + '자 이하로 적으세요.');
  return s.trim();
};
// 다음 게시 시각(한국 시간). 예: 월·목 09:00 → 지금 이후 가장 가까운 월·목 9시
function contentSlot(repeat, after) {
  const [h, m] = repeat.time.split(':').map(Number);
  const today = Math.floor((after + 32400) / contentDay);
  for (let day = today; day < today + 9; day++) {
    const at = day * contentDay + h * 3600 + m * 60 - 32400;
    if (at > after && repeat.days.includes((day + 4) % 7)) return at;
  }
  return null;
}
function contentRuleOf(data) {
  const mode = data.mode ?? 'review';
  ensure(['review', 'auto'].includes(mode), 400);
  let repeat = null;
  if (data.repeat) {
    const { days, time, lead = 24 } = data.repeat;
    ensure(Array.isArray(days) && days.length && new Set(days).size === days.length && days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6), 400,
      '올릴 요일을 하나 이상 고르세요.');
    ensure(typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time), 400, '올릴 시각을 확인하세요. 예: 09:00');
    ensure([6, 12, 24, 48].includes(lead), 400);
    repeat = { days: [...days].sort(), time, lead };
  }
  return {
    about: contentLine(data.about, 1000, '계정 소개'),
    audience: contentLine(data.audience, 300, '읽는 사람'),
    tone: contentLine(data.tone, 300, '말투'),
    avoid: contentLine(data.avoid, 500, '피할 것'),
    topics: contentLine(data.topics, 1500, '다룰 주제'),
    channels: contentChannels(data.channels),
    mode,
    repeat,
  };
}
async function contentRule(db, owner) {
  const row = await first(db, 'SELECT * FROM ieum_content_rule WHERE owner=?', owner);
  return row && { ...JSON.parse(row.body), next_at: row.next_at, problem: row.problem };
}
async function contentRuleSave(env, owner, data, req) {
  const db = env.DB, rule = contentRuleOf(data), now = stamp();
  ensure(rule.about, 400, '계정 소개를 적어 주세요. 예: 동네 빵집. 매일 아침 구운 빵을 소개합니다.');
  const before = await contentRule(db, owner);
  const next = rule.repeat ? contentSlot(rule.repeat, now + rule.repeat.lead * 3600) : null;
  await run(db, `INSERT INTO ieum_content_rule(owner,body,next_at,problem,updated_at) VALUES(?,?,?,NULL,?)
    ON CONFLICT(owner) DO UPDATE SET body=excluded.body,next_at=excluded.next_at,problem=NULL,updated_at=excluded.updated_at`,
  owner, JSON.stringify(rule), next, now);
  if (rule.mode === 'review') {
    // 끄는 순간부터는 내가 본 글만 올라간다: 만드는 중인 것도, 피클이 예약해 둔 것도 승인을 기다린다.
    await run(db, "UPDATE ieum_content SET body=json_set(body,'$.mode','review') WHERE owner=? AND cancelled_at IS NULL AND json_extract(body,'$.mode')='auto'", owner);
    const back = await all(db, `UPDATE ieum_post SET status='review',note='승인 없이 올리기를 꺼서 승인을 기다립니다.',version=version+1,updated_at=?
      WHERE owner=? AND status='scheduled' AND approved_by='pickle' AND NOT EXISTS (${contentBusy}) RETURNING id`, now, owner);
    for (const { id } of back) await contentUnschedule(db, id);
  }
  if ((before?.mode ?? 'review') !== rule.mode) await securityLog(db, owner, rule.mode === 'auto' ? 'content_auto_on' : 'content_auto_off', req);
}

// ── 만들기: 피클에게 배정 요청을 보낸다 ─────────────────────────
const contentDirective = (channels, mode) => [
  '피클이 나누고 통제하는 콘텐츠 업무입니다. 올릴 곳: ' + contentNames(channels) + '.',
  '① 피클: 자료 조사와 기획 방향(주제·핵심 메시지·구성)을 알맞은 비서에게 나눠 맡기고, 순서의 마지막은 뮤즈로 두세요. 사진이 필요하면 이미지 결과물(jpg)을, 웹에서 찾아야 할 사실이 있으면 조사 결과물(research, md)을 더하세요.',
  '② 맡은 비서: 사실은 출처와 함께, 기획은 바로 글로 옮길 수 있게 정리해 다음 담당에게 넘기세요(handoff).',
  '③ 뮤즈: 앞 단계 자료로 올릴 글을 완성해 ieum_post {"op":"upload","id":업무번호,"text":"…"}로 올린 뒤 ieum_submit으로 같은 글을 제출하세요. 올릴 곳마다 글을 다르게 하려면 instagram·threads·facebook 칸을 쓰세요. 쓸 수 있는 사진과 글자 수는 ieum_post {"op":"get","id":업무번호}로 확인합니다.',
  '④ 피클: ieum_post get으로 올라온 글과 사진을 보고 사실·표현·저작권을 확인하세요. 고칠 것이 있으면 action=return, target=muse로 되돌리고, 괜찮으면 최종 보고하세요.',
  '게시는 ' + (mode === 'auto' ? '피클의 최종 보고 뒤' : '피클의 최종 보고와 사용자 승인 뒤') + ' 이음 서버가 합니다. 비서는 인스타그램·페이스북·쓰레드에 직접 올리지 마세요.',
].join('\n');
async function contentRecent(db, owner) {
  const rows = await all(db, `SELECT p.texts,t.channel,t.done_at,t.reaction FROM ieum_post_target t JOIN ieum_post p ON p.id=t.post_id
    WHERE t.owner=? AND t.status='done' ORDER BY t.done_at DESC LIMIT 9`, owner);
  return rows.map((r) => {
    const x = r.reaction ? JSON.parse(r.reaction) : null;
    return '- ' + contentKst(r.done_at) + ' ' + socialKinds[r.channel].name + ' “' + [...contentTextOf(JSON.parse(r.texts), r.channel).replace(/\s+/g, ' ')].slice(0, 60).join('') + '”' +
      (x ? ' · ' + [x.views !== undefined && '조회 ' + x.views, '좋아요 ' + x.likes, '댓글 ' + x.comments].filter(Boolean).join(' · ') : '');
  });
}
async function contentStart(env, owner, input) {
  const db = env.DB, rule = await contentRule(db, owner);
  ensure(rule, 409, '먼저 계정 소개와 올릴 곳을 저장하세요.');
  const request = valid(input.request_id, 128), topic = contentLine(input.topic, 500, '주제');
  const channels = input.channels ? contentChannels(input.channels) : rule.channels;
  const mode = rule.mode, at = contentWhen(input.publish_at);
  const old = await first(db, 'SELECT id FROM ieum_content WHERE owner=? AND request_id=?', owner, request);
  const planned = await first(db, 'SELECT id FROM ieum_plan_request WHERE owner=? AND request_id=?', owner, request);
  ensure(!planned || old, 409, '같은 요청 번호에 다른 자료가 있습니다.');
  if (old && planned) return { ok: true, id: old.id };
  const off = await roleOffList(db, owner), reach = await deliverableReach(db, owner);
  ensure(!off.includes('muse'), 409, '뮤즈가 꺼져 있습니다. 협업 운영에서 뮤즈를 켜 주세요.');
  ensure(reach.includes('muse'), 409, '마지막에 올릴 뮤즈가 연결되어 있지 않습니다. 협업 운영에서 뮤즈를 먼저 연결하세요.');
  const title = '콘텐츠 · ' + (topic ? [...topic.replace(/\s+/g, ' ')].slice(0, 60).join('') : at ? contentKst(at) + ' 게시' : '주제 정하기부터');
  const recent = await contentRecent(db, owner);
  const line = (name, value) => (value ? ['[' + name + '] ' + value] : []);
  const source = [
    '[만들 것] ' + contentNames(channels) + '에 올릴 글 1건' + (at ? ' · 게시 예정 ' + contentKst(at) + '(한국 시간)' : ''),
    '[주제] ' + (topic || '정해지지 않았습니다. 아래 소개와 최근 글을 보고 겹치지 않게 정하세요.'),
    ...line('다룰 주제', topic ? '' : rule.topics), ...line('계정 소개', rule.about), ...line('읽는 사람', rule.audience),
    ...line('말투', rule.tone), ...line('피할 것', rule.avoid),
    '[올릴 곳 규칙]', ...channels.map((c) => '- ' + socialKinds[c].name + ': ' + contentLimits[c].hint),
    ...(recent.length ? ['[최근 올린 글과 반응]', ...recent] : []),
  ].join('\n');
  // 기록을 먼저 남겨, 피클이 배정 요청을 읽는 순간부터 콘텐츠 업무로 알아본다.
  const row = old || await first(db, 'INSERT INTO ieum_content(owner,request_id,title,body,created_at) VALUES(?,?,?,?,?) RETURNING id',
    owner, request, title, JSON.stringify({ channels, mode, publish_at: at, topic }), stamp());
  try {
    await planAction(db, { owner, role: 'owner' }, {
      action: 'create', request_id: request, title, source, directive: contentDirective(channels, mode),
      roles: workers.filter((r) => r === 'muse' || (reach.includes(r) && !off.includes(r))),
      workflow: 'sequential',
      ...(channels.includes('instagram') ? { deliverables: [{ kind: 'image', format: 'jpg', options: { ratio: '4:5' } }] } : {}),
    });
  } catch (e) {
    await run(db, 'DELETE FROM ieum_content WHERE owner=? AND id=? AND job_id IS NULL', owner, row.id);
    throw e;
  }
  return { ok: true, id: row.id };
}
// 게시 시각. 비었으면 null, 지난 시각은 '지금'으로 본다.
function contentWhen(value) {
  if (value === undefined || value === null) return null;
  ensure(Number.isSafeInteger(value) && value > 0 && value < stamp() + 180 * contentDay, 400, '게시할 시각은 180일 안에서 고르세요.');
  return value;
}
// 배정 요청이 콘텐츠 업무인지(worker/plan.js·index.js가 묻는다)
const contentRequests = (db, owner, list) => list.length
  ? contentSafe(async () => new Set((await all(db, 'SELECT request_id FROM ieum_content WHERE owner=? AND cancelled_at IS NULL AND request_id IN (SELECT value FROM json_each(?))',
    owner, JSON.stringify(list))).map((r) => r.request_id)), new Set())
  : new Set();
const contentPlanRule = '콘텐츠 업무입니다. roles에 muse를 꼭 넣고, order의 마지막을 muse로 두세요. 예) dots(조사) → duet(기획) → muse(글 완성·업로드). 웹 검색이 필요하면 정해진 결과물 뒤에 {"kind":"research","format":"md","role":"dots"}를 더하세요.';
// 뮤즈가 빠지거나 마지막이 아니면 등록하지 않는다. 순서를 안 적었으면 조사하는 비서들 → 듀엣(기획) → 뮤즈로 한다.
function contentOrder(roles, order) {
  ensure(roles.includes('muse'), 409, contentPlanRule);
  if (order === undefined || order === null) return [...workers.filter((r) => roles.includes(r) && !['duet', 'muse'].includes(r)), ...['duet', 'muse'].filter((r) => roles.includes(r))];
  ensure(Array.isArray(order) && order.at(-1) === 'muse', 409, contentPlanRule);
  return order;
}
const contentLink = (db, owner, request, job) => run(db, 'UPDATE ieum_content SET job_id=? WHERE owner=? AND request_id=? AND job_id IS NULL', job, owner, request);
const contentJobs = (db, owner) => contentSafe(async () => new Set((await all(db, 'SELECT job_id AS id FROM ieum_content WHERE owner=? AND job_id IS NOT NULL AND EXISTS (SELECT 1 FROM ieum_post WHERE content_id=ieum_content.id) AND cancelled_at IS NULL', owner)).map((r) => r.id)), new Set());
// 수정 요청을 콘텐츠로 이을 수 있는가: 아직 한 곳에도 올리지 않은 콘텐츠의 업무
const contentOpen = (db, owner, job) => contentSafe(() => first(db, `SELECT id FROM ieum_content WHERE owner=? AND job_id=? AND cancelled_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM ieum_post WHERE content_id=ieum_content.id AND EXISTS (${contentBusy}))`, owner, job), null);
const contentOfJob = (db, owner, job) => contentSafe(() => first(db, 'SELECT * FROM ieum_content WHERE owner=? AND job_id=? AND cancelled_at IS NULL', owner, job), null);

// ── 발행안 ───────────────────────────────────────────────────
const contentImages = (db, post) => all(db, 'SELECT * FROM ieum_post_image WHERE post_id=? ORDER BY position,id', post);
const contentPostRow = async (db, owner, id) => {
  ensure(Number.isSafeInteger(id) && id > 0, 400);
  const row = await first(db, 'SELECT * FROM ieum_post WHERE owner=? AND id=?', owner, id);
  ensure(row, 404, '발행안을 찾을 수 없습니다.');
  return row;
};
function contentTexts(data) {
  const out = {};
  for (const key of ['all', ...socialChannels]) {
    const value = data[key];
    if (value === undefined || value === null || (key !== 'all' && !String(value).trim())) continue;
    ensure(typeof value === 'string' && [...value].length <= contentTextMax && !value.includes('\0'), 400, '글은 5,000자 이하로 적으세요.');
    out[key] = value.trim();
  }
  return out;
}
// 이 업무와, 고쳐 달라고 해서 이어진 앞 업무 모두(처음 업무까지)
const contentChain = `WITH RECURSIVE up(id,parent_id) AS (SELECT id,parent_id FROM ieum_job WHERE owner=? AND id=?
  UNION SELECT j.id,j.parent_id FROM ieum_job j JOIN up ON j.id=up.parent_id AND j.owner=?) SELECT id FROM up`;
// 이 콘텐츠에서 쓸 수 있는 사진: 업무(수정 요청이면 앞 업무들도)의 원문·결과 사진 가운데 최신 것.
// 고쳐 달라고 한 결과물 사진과, 새로 낸 사진이 대신한 옛 사진은 뺀다. made: 결과물로 낸 사진(내가 대신 올린 것도)
const contentFiles = (db, owner, job) => all(db, `SELECT f.*,(f.kind='result' OR EXISTS (${contentDue()})) AS made FROM ieum_file f
  WHERE f.owner=? AND f.job_id IN (${contentChain})
  AND f.mime LIKE 'image/%' AND f.drive_url IS NULL AND f.kind IN ('source','result')
  AND NOT EXISTS (SELECT 1 FROM ieum_file n WHERE n.owner=f.owner AND n.previous_id=f.file_id)
  AND NOT EXISTS (${contentDue("AND d.status='revision'")})
  AND NOT (f.kind='result' AND EXISTS (SELECT 1 FROM ieum_file n WHERE n.owner=f.owner AND n.job_id>f.job_id AND n.job_id IN (${contentChain}) AND n.author=f.author AND n.kind='result' AND n.mime LIKE 'image/%'))
  AND (f.kind<>'result' OR EXISTS (${contentDue()}) OR (f.upload_id NOT LIKE 'deliverable:%' AND NOT EXISTS (SELECT 1 FROM ieum_deliverable d
    WHERE d.owner=f.owner AND d.job_id=f.job_id AND d.kind='image' AND d.role=f.author AND (d.uploaded_by='owner' OR (d.revision>0 AND d.file_id>f.file_id)))))
  ORDER BY f.file_id`, owner, owner, job, owner, owner, job, owner);
const contentDue = (more = '') => `SELECT 1 FROM ieum_deliverable d WHERE d.owner=f.owner AND d.job_id=f.job_id AND d.file_id=f.file_id ${more}`;
// 비서에게는 결과 사진과 공유받은 원문 사진만 보인다. 관리자 전용으로 둔 사진은 번호를 알아도 쓸 수 없다.
const contentPool = async (db, user, job) => (await contentFiles(db, user.owner, job)).filter((f) => f.made || libraryReadable(f, user));
// 사진을 읽어 크기를 잰다. soft면 읽지 못하는 사진은 건너뛴다(이음이 저절로 붙일 때).
async function contentRead(env, files, soft = false) {
  const bucket = libraryStorage(env), out = [];
  for (const f of files) {
    const bytes = await libraryBytes(bucket, f.object_key).catch((e) => { if (!soft) throw e; });
    const info = bytes && contentImageInfo(bytes);
    if (!info && soft) continue;
    ensure(info, 400, '사진 #' + f.file_id + '을(를) 읽을 수 없습니다. jpg나 png로 올리세요.');
    out.push({ file_id: f.file_id, object_key: f.object_key, size: f.size, ...info });
  }
  return out;
}
// 비서가 올린 글을 저장한다. 사진을 말하지 않으면 업무에 모인 결과 사진을 쓰고, 이미 붙어 있으면 그대로 둔다.
async function contentPut(env, owner, content, { texts, files, author, note = null, alt = null, real = false, user = { owner, role: 'muse' } }) {
  const db = env.DB, now = stamp(), { channels } = JSON.parse(content.body);
  const old = await first(db, 'SELECT * FROM ieum_post WHERE owner=? AND content_id=?', owner, content.id);
  // 사진 없이 올리겠다고 한 글(빈 목록)에는 지금까지 온 사진을 다시 붙이지 않는다(contentRefresh는 이 시각 뒤에 온 사진만 본다).
  const at = files && !files.length ? now + 1 : now; // 예) file_ids: []
  ensure(!old || ['uploaded', 'review'].includes(old.status), 409, '이미 게시가 정해진 글입니다. 고치려면 사용자의 수정 요청을 기다리세요.');
  const on = old ? await contentImages(db, old.id) : [], pool = await contentPool(db, user, content.job_id);
  // 붙어 있는 사진을 계속 쓸 수 있는지는 뮤즈 기준으로 본다. 예) 뮤즈에게만 공유한 내 사진은 피클이 글만 고쳐도 남는다.
  const still = (await contentPool(db, { owner, role: 'muse' }, content.job_id)).filter((f) => on.some((x) => x.file_id === f.file_id));
  // 승인 화면에서 내가 직접 넣은 사진은 비서가 다른 사진으로 바꾸지 못한다. 고쳐 달라고 한 뒤에도 그대로 둔다.
  const own = on.some((x) => !x.file_id), kept = own && !!files;
  let chosen = null;
  if (files && !kept) {
    ensure(files.length <= 10 && new Set(files).size === files.length, 400, '사진은 서로 다른 10장까지 고르세요.');
    chosen = files.map((id) => [...pool, ...still].find((f) => f.file_id === id));
    ensure(chosen.every(Boolean), 400, '이 업무에 있는 사진 번호만 쓸 수 있습니다. 예: ieum_post {"op":"get"}의 images');
  } else if (!own && (!on.length || on.some((x) => contentGone(x, still))))
    // 사진 없이 둔 글에는 그 뒤에 온 사진만 붙인다. 일부러 뺀 사진이 글만 고칠 때 되살아나지 않는다.
    chosen = pool.filter((f) => f.made && (!old || on.length || f.created_at >= old.updated_at)).slice(0, 10);
  const images = chosen && await contentRead(env, chosen, !files);
  // AI 표시: 비서가 만든 사진이 하나라도 있으면 붙인다. 사용자가 준 사진만 썼고 비서도 그렇다고 하면 뺀다.
  const made = (chosen || []).some((f) => f.author !== 'owner');
  const label = chosen ? Number(chosen.length > 0 && (made || !real)) : old.ai_label;
  const saved = old
    ? await first(db, `UPDATE ieum_post SET texts=?,author=?,note=?,ai_label=?,status='uploaded',version=version+1,updated_at=? WHERE id=? AND version=? AND status IN ('uploaded','review') RETURNING id,version`,
      JSON.stringify(texts), author, note, label, at, old.id, old.version)
    : await first(db, `INSERT INTO ieum_post(owner,content_id,author,status,texts,channels,ai_label,note,created_at,updated_at) VALUES(?,?,?,'uploaded',?,?,?,?,?,?)
      ON CONFLICT(content_id) DO NOTHING RETURNING id,version`,
      owner, content.id, author, JSON.stringify(texts), JSON.stringify(channels), label, note, now, at);
  ensure(saved, 409, '방금 다른 곳에서 바뀌었습니다. 다시 확인하세요.');
  if (images) await contentReplace(env, owner, saved.id, images.map((x) => ({ ...x, alt })));
  return { ...saved, kept };
}
// 비서가 열어 볼 수 있는 사진(op=image는 1MB까지). 피클이 열 수 없는 사진은 피클이 본 것으로 치지 않는다.
const contentOpenable = (files) => files.filter((f) => f.size <= 1024 * 1024);
// 붙여 둔 업무 사진을 이제 쓸 수 없는가(새 사진이 대신했거나, 고쳐 달라고 했거나, 공유를 거뒀거나)
const contentGone = (image, pool) => !!image.file_id && !pool.some((f) => f.file_id === image.file_id);
// 늦게 온 사진을 붙이고, 쓸 수 없게 된 사진은 새 사진으로 바꾼다. 바뀌었으면 새 발행안을, 아니면 null을 돌려준다.
async function contentRefresh(env, owner, post, job) {
  const db = env.DB, now = stamp(), images = await contentImages(db, post.id), pool = await contentPool(db, { owner, role: 'muse' }, job);
  const gone = images.filter((x) => contentGone(x, pool)), from = Math.min(...gone.map((x) => x.file_id));
  if (images.length && !gone.length) return null;
  const come = pool.filter((f) => !images.some((x) => x.file_id === f.file_id) &&
    (gone.some((x) => x.file_id === f.previous_id) || (f.made && (gone.length ? f.file_id > from : f.created_at >= post.updated_at))));
  const fresh = await contentRead(env, come, true);
  if (!fresh.length && !gone.length) return null;
  const list = (images.length ? images.flatMap((x) => (x === gone[0] ? fresh : gone.includes(x) ? [] : [x])) : fresh).slice(0, 10);
  const saved = await first(db, `UPDATE ieum_post SET version=version+1,updated_at=?,ai_label=CASE WHEN ? THEN 1 ELSE ai_label END,
    note=CASE WHEN status='review' AND ? THEN '사진이 도착해 붙였습니다. 확인한 뒤 승인하세요.' ELSE note END WHERE id=? AND version=? AND status IN ('uploaded','review') RETURNING *`,
  now, fresh.length, fresh.length, post.id, post.version);
  if (!saved) return null;
  await db.batch([...gone.map((x) => q(db, 'DELETE FROM ieum_post_image WHERE id=?', x.id)),
    ...list.map((x, i) => (x.id ? q(db, 'UPDATE ieum_post_image SET position=? WHERE id=?', i, x.id) : contentImageAdd(db, owner, post.id, x, i)))]);
  await contentForget(env, gone);
  return saved;
}
const contentImageAdd = (db, owner, post, x, position) => q(db,
  'INSERT INTO ieum_post_image(owner,post_id,position,file_id,object_key,mime,size,width,height,alt) VALUES(?,?,?,?,?,?,?,?,?,?)',
  owner, post, position, x.file_id ?? null, x.object_key, x.mime, x.size, x.width, x.height, x.alt ?? null);
async function contentReplace(env, owner, post, images) {
  const db = env.DB, before = await contentImages(db, post);
  await db.batch([q(db, 'DELETE FROM ieum_post_image WHERE post_id=?', post), ...images.map((x, i) => contentImageAdd(db, owner, post, x, i))]);
  await contentForget(env, before);
}
// 콘텐츠 화면에서 올린 사진(내가 넣은 것, 비율을 맞춘 것)만 지운다. 업무 파일은 보관함의 것이다.
const contentForget = (env, images) => libraryCleanup(libraryStorage(env), images.map((x) => x.object_key).filter((key) => key.startsWith('content/')));

// ── 비서 도구 ieum_post ───────────────────────────────────────
function contentTool() {
  return tool('ieum_post',
    '콘텐츠 업무(제목이 ‘콘텐츠 ·’)의 올릴 글을 이음에 올리고 확인합니다. 외부에 게시하는 도구가 아닙니다. 게시는 승인 뒤 이음 서버가 합니다. ' +
      'op=get: 올릴 곳 규칙, 쓸 수 있는 사진 번호, 지금 올라온 글. op=image: 사진 보기(id, file_id). ' +
      'op=upload: 글 올리기(id, text). 올릴 곳마다 다르게 쓰려면 instagram·threads·facebook에 각각 적습니다. file_ids를 빼면 업무의 결과 사진을 쓰고, 이미 붙은 사진이 있으면 그대로 둡니다. 사진 없이 둔 글에는 그 뒤에 온 사진만 붙습니다. 다시 올리면 글이 바뀝니다.',
    {
      op: { type: 'string', enum: ['get', 'image', 'upload'] },
      id: num,
      file_id: num,
      text: { ...str, maxLength: contentTextMax, description: '모든 곳에 함께 쓰는 글' },
      instagram: { ...str, maxLength: contentTextMax, description: '인스타그램에만 쓰는 글. 2,200자 이하' },
      threads: { ...str, maxLength: contentTextMax, description: '쓰레드에만 쓰는 글. 500자 이하' },
      facebook: { ...str, maxLength: contentTextMax, description: '페이스북에만 쓰는 글' },
      file_ids: { type: 'array', items: num, maxItems: 10, description: '사진 번호. 적은 순서대로 올라갑니다.' },
      alt: { ...str, maxLength: 1000, description: '사진 설명(눈이 불편한 분에게 읽어 주는 글)' },
      real_photo: { type: 'boolean', description: '사용자가 준 실제 사진만 썼으면 true. 아니면 AI 표시가 붙습니다.' },
      note: { ...str, maxLength: 500, description: '사용자에게 남기는 말. 예: 가격은 확인이 필요합니다.' },
    },
    ['op', 'id'], false);
}
function contentPostView(post, images, body) {
  const texts = JSON.parse(post.texts), channels = JSON.parse(post.channels);
  return {
    version: post.version,
    status: post.status,
    texts,
    images: images.map((x) => ({ file_id: x.file_id, ...(x.file_id ? {} : { by: 'owner' }), width: x.width, height: x.height, alt: x.alt })),
    ai_label: !!post.ai_label,
    note: post.note,
    checks: Object.fromEntries(channels.map((c) => [c, contentCheck(c, contentTextOf(texts, c), images)])),
    ...(body ? { publish_at: body.publish_at, mode: body.mode } : {}),
  };
}
async function contentToolRun(env, user, args) {
  const db = env.DB, { owner, role } = user;
  ensure(['muse', 'pickle'].includes(role), 403);
  const job = await libraryJob(db, user, args.id), content = await contentOfJob(db, owner, job.id);
  ensure(content, 404, '콘텐츠 업무가 아닙니다. 이 도구는 제목이 ‘콘텐츠 ·’로 시작하는 업무에만 씁니다.');
  const body = JSON.parse(content.body);
  if (args.op === 'image') {
    const file = (await contentPool(db, user, job.id)).find((f) => f.file_id === args.file_id);
    ensure(file, 404, '이 업무에 있는 사진 번호를 고르세요.');
    ensure(contentOpenable([file]).length, 400, '1MB가 넘는 사진은 볼 수 없습니다.' + (role === 'muse' ? ' 번호만으로도 올릴 수 있습니다.' : ' 사진은 사용자가 확인합니다.'));
    const bytes = await libraryBytes(libraryStorage(env), file.object_key);
    ensure(libraryImageMatch(file.mime, bytes), 400, '이미지 형식과 파일 내용이 다릅니다.');
    return { file: { file_id: file.file_id, name: file.name }, image: { type: 'image', mimeType: file.mime, data: libraryBase64(bytes) } };
  }
  let saved = null;
  if (args.op === 'upload') {
    checkAgentWrite(user);
    const flow = job.flow && JSON.parse(job.flow);
    ensure(flow && flow.active === role && !flow.blocked && !job.final && !job.closed_at, 409,
      role === 'muse' ? '뮤즈 차례일 때만 올릴 수 있습니다. 이미 제출했다면 피클의 확인을 기다리세요.' : '피클이 확인할 차례일 때만 고칠 수 있습니다.');
    const texts = contentTexts({ all: args.text, instagram: args.instagram, threads: args.threads, facebook: args.facebook });
    ensure(body.channels.every((c) => contentTextOf(texts, c)), 400, '올릴 글을 적어 주세요. 예: "text":"오늘 구운 소금빵을 소개합니다."');
    ensure(args.file_ids === undefined || (Array.isArray(args.file_ids) && args.file_ids.every((x) => Number.isSafeInteger(x))), 400);
    const over = body.channels.flatMap((c) => contentCheck(c, contentTextOf(texts, c), []).problems.filter((p) => !/사진/.test(p)).map((p) => socialKinds[c].name + ': ' + p));
    ensure(!over.length, 400, over.join(' '));
    saved = await contentPut(env, owner, content, { texts, files: args.file_ids, author: role, note: contentLine(args.note, 500, '남기는 말') || null,
      alt: contentLine(args.alt, 1000, '사진 설명') || null, real: args.real_photo === true, user });
  } else ensure(args.op === 'get', 400);
  let post = await first(db, 'SELECT * FROM ieum_post WHERE owner=? AND content_id=?', owner, content.id);
  if (post?.status === 'uploaded' && post.author !== 'draft') post = (await contentRefresh(env, owner, post, job.id)) || post;
  if (role === 'pickle' && post?.status === 'uploaded') await contentLooked(db, post);
  const files = await contentPool(db, user, job.id), view = post && contentPostView(post, await contentImages(db, post.id), body);
  // 피클에게 공유하지 않았거나 너무 큰 사진은 번호만 알린다. 이런 글은 승인 없이 올리기여도 내가 확인한다(contentReview).
  if (role === 'pickle') for (const x of view?.images ?? []) if (contentGone(x, contentOpenable(files))) x.locked = true;
  const waiting = await first(db, "SELECT count(*) AS n FROM ieum_deliverable WHERE owner=? AND job_id=? AND kind='image' AND status IN ('requested','accepted','revision')", owner, job.id);
  return {
    ok: true,
    id: job.id,
    channels: body.channels.map((c) => ({ channel: c, name: socialKinds[c].name, rule: contentLimits[c].hint })),
    images: files.map((f) => ({ file_id: f.file_id, name: f.name, by: f.author, kind: f.kind, size: f.size })),
    ...(waiting.n && !files.length ? { images_waiting: '사진이 아직 오지 않았습니다. 글을 먼저 올리세요. 사진이 오면 이음이 붙입니다.' } : {}),
    post: view ?? null,
    ...(saved?.kept ? { photos_kept: '사용자가 직접 넣은 사진이 있어 사진은 그대로 두었습니다.' } : {}),
    ...(view?.images.some((x) => x.locked) ? { photos_locked: 'locked 사진은 나에게 공유되지 않았거나 1MB가 넘어 볼 수 없습니다. 글만 확인하세요. 사진은 사용자가 확인합니다.' } : {}),
    publish: '이음 서버가 ' + (body.publish_at ? contentKst(body.publish_at) + '(한국 시간)에 ' : '') + (body.mode === 'auto' ? '피클 확인 뒤 저절로' : '사용자가 승인한 뒤') + ' 게시합니다. 직접 게시하지 마세요.',
    ...(saved ? { next: role === 'muse' ? '이제 ieum_submit으로 같은 글을 제출하세요.' : '이제 최종 보고를 저장하세요.' } : {}),
  };
}

// ── 단계 넘기기: 뮤즈 제출 → 피클 확인 → 내 승인(또는 저절로 예약) ───
// 뮤즈가 도구로 올리지 않고 글만 제출했거나, 되돌려 받은 뒤 다시 올리지 않았으면(author='draft') 제출한 글을 따른다.
async function contentSettle(env, owner) {
  const db = env.DB;
  // 뮤즈가 낸 글을 발행안으로 만들고, 피클의 최종 보고가 있으면 내 확인으로 넘긴다. 뮤즈가 빠졌어도 올라온 글은 넘긴다.
  const rows = await all(db, `SELECT c.*,j.muse,j.final,p.id AS post_id,p.author FROM ieum_content c JOIN ieum_job j ON j.owner=c.owner AND j.id=c.job_id
    LEFT JOIN ieum_post p ON p.content_id=c.id WHERE c.owner=? AND c.cancelled_at IS NULL AND (j.closed_at IS NULL OR j.final IS NOT NULL)
    AND ((j.muse IS NOT NULL AND (p.id IS NULL OR (p.status='uploaded' AND p.author='draft'))) OR (j.final IS NOT NULL AND p.status='uploaded')) ORDER BY c.id LIMIT 3`, owner);
  for (const c of rows) {
    try {
      if (c.muse && (!c.post_id || c.author === 'draft')) await contentPut(env, owner, c, { texts: { all: [...c.muse].slice(0, contentTextMax).join('') }, author: 'submitted',
        note: '뮤즈가 제출한 글로 이음이 만들었습니다. 안내 문장이 섞였는지 확인하세요.' });
      if (c.final) await contentReview(env, owner, c);
    } catch (e) {
      console.warn('Content will be settled later', c.id, e?.message);
    }
  }
}
// 글보다 늦게 온 결과 사진, 다시 만든 사진을 승인 전까지 붙인다.
async function contentPhotos(env, owner) {
  const db = env.DB;
  const rows = await all(db, `SELECT p.*,c.job_id FROM ieum_post p JOIN ieum_content c ON c.id=p.content_id JOIN ieum_job j ON j.owner=c.owner AND j.id=c.job_id
    WHERE p.owner=? AND c.cancelled_at IS NULL AND p.status IN ('uploaded','review') AND p.author<>'draft' AND EXISTS (SELECT 1 FROM ieum_deliverable d WHERE d.owner=p.owner
      AND d.job_id IN (j.id,j.parent_id) AND d.kind='image' AND d.status='submitted' AND d.updated_at>=p.updated_at
      AND NOT EXISTS (SELECT 1 FROM ieum_post_image i WHERE i.post_id=p.id AND i.file_id=d.file_id)) ORDER BY p.updated_at LIMIT 3`, owner);
  // 붙일 수 없는 사진이었으면 본 것으로 적어 두고 다시 살피지 않는다.
  for (const p of rows)
    if (!(await contentRefresh(env, owner, p, p.job_id))) await run(db, 'UPDATE ieum_post SET updated_at=? WHERE id=? AND version=?', stamp() + 1, p.id, p.version);
}
// 되돌림과 수정 요청: 올라온 글은 두고, 뮤즈가 다시 올리거나 제출할 때까지 기다린다.
// 예약해 둔 글이면 예약도 푼다. 올리는 중이거나 이미 올린 글은 건드리지 않고 null을 돌려준다.
// updated_at은 그대로 둔다. 되돌리기 바로 앞에 온 사진도 ‘글을 올린 뒤에 온 사진’으로 붙어야 한다(contentPut).
const contentReturned = (db, owner, job) => contentSafe(async () => {
  const back = await first(db, `UPDATE ieum_post SET status='uploaded',author='draft',version=version+1
    WHERE content_id=(SELECT id FROM ieum_content WHERE owner=? AND job_id=?) AND status IN ('uploaded','review','scheduled','failed') AND NOT EXISTS (${contentBusy}) RETURNING id`, owner, job);
  if (back) await contentUnschedule(db, back.id);
  return back;
}, null);
async function contentReview(env, owner, content) {
  const db = env.DB, now = stamp(), body = JSON.parse(content.body);
  let post = await first(db, 'SELECT * FROM ieum_post WHERE owner=? AND content_id=?', owner, content.id);
  post = (await contentRefresh(env, owner, post, content.job_id)) || post;
  let why = null;
  if (body.mode === 'auto') {
    why = !content.muse ? '뮤즈가 빠져 마지막 글을 다시 보지 못했습니다.' : post.author === 'submitted' ? '뮤즈가 글만 제출해 확인이 필요합니다.'
      : post.seen !== post.version ? '피클이 마지막 글과 사진을 보지 않고 보고해 확인이 필요합니다.'
        : body.publish_at && body.publish_at < now - contentDay ? '정한 시각이 하루 넘게 지났습니다.' : null;
    const images = why ? [] : await contentImages(db, post.id), seen = why ? [] : await contentPool(db, { owner, role: 'pickle' }, content.job_id);
    if (images.some((x) => contentGone(x, seen))) why = '피클에게 공유하지 않은 사진이 있어 확인이 필요합니다.';
    else if (images.some((x) => contentGone(x, contentOpenable(seen)))) why = '1MB가 넘어 피클이 보지 못한 사진이 있어 확인이 필요합니다.';
    why ??= await contentReady(db, owner, post, images, true);
    if (!why) return contentSchedule(db, owner, post, Math.max(now, body.publish_at || 0), 'pickle');
    why = '저절로 올리지 않았습니다. ' + why;
  } else if (!content.muse) why = '뮤즈가 빠져 마지막 글을 다시 보지 못했습니다. 글을 확인하고 고치세요.';
  await run(db, "UPDATE ieum_post SET status='review',note=coalesce(?,note),updated_at=? WHERE id=? AND version=? AND status='uploaded'", why, now, post.id, post.version);
}
// 피클이 ieum_post로 글을 읽은 버전을 적는다. 그 뒤에 바뀌지 않은 글만 저절로 올라갈 수 있다.
const contentLooked = (db, post) => (post.seen === post.version ? null : run(db, 'UPDATE ieum_post SET seen=version WHERE id=? AND version=?', post.id, post.version));
// 피클의 전용 화면(브라우저)에는 올라온 글이 있는 업무, 버전, 올리는 방식만 알린다. 글은 피클이 단추를 누를 때 ieum_post로 읽는다.
const contentPosts = (db, owner) => contentSafe(async () => Object.fromEntries((await all(db, `SELECT c.job_id,p.version,json_extract(c.body,'$.mode') AS mode FROM ieum_post p JOIN ieum_content c ON c.id=p.content_id
  JOIN ieum_job j ON j.owner=c.owner AND j.id=c.job_id WHERE p.owner=? AND p.status='uploaded' AND p.author<>'draft' AND c.cancelled_at IS NULL AND j.muse IS NOT NULL
  AND j.final IS NULL AND j.closed_at IS NULL ORDER BY p.id DESC LIMIT 10`, owner)).map((p) => [p.job_id, { version: p.version, mode: p.mode }])), {});
// 게시할 수 있으면 null, 아니면 고칠 것을 한 문장으로
async function contentReady(db, owner, post, images, auto = false) {
  const accounts = await socialList(db, owner), texts = JSON.parse(post.texts), out = [];
  for (const c of JSON.parse(post.channels)) {
    const a = accounts.find((x) => x.channel === c), check = contentCheck(c, contentTextOf(texts, c), images);
    if (a.choose) out.push(socialPickText(c));
    else if (!a.connected || a.problem) out.push(a.name + ' 계정을 먼저 연결하세요.');
    out.push(...check.problems.map((p) => a.name + ': ' + p));
    if (check.convert) out.push(a.name + ': 사진을 올릴 수 있는 형식으로 바꿔야 합니다.' + (auto ? ' 이음에서 승인하면 저절로 바뀝니다.' : ''));
  }
  return out.length ? out.join(' ') : null;
}
async function contentSchedule(db, owner, post, at, by) {
  const now = stamp(), channels = JSON.parse(post.channels);
  // 예약과 올릴 곳을 한 번에 적는다. 중간에 끊겨 예약만 남지 않게 한다. 승인 없이 올리기를 방금 껐으면 예약하지 않는다.
  const [saved] = await db.batch([
    q(db, `UPDATE ieum_post SET status='scheduled',publish_at=?,approved_by=?,approved_at=?,updated_at=? WHERE owner=? AND id=? AND version=?
      AND status IN ('uploaded','review','scheduled') AND NOT EXISTS (${contentBusy})
      ${by === 'pickle' ? "AND EXISTS (SELECT 1 FROM ieum_content c WHERE c.id=content_id AND json_extract(c.body,'$.mode')='auto')" : ''} RETURNING id`, at, by, now, now, owner, post.id, post.version),
    q(db, `DELETE FROM ieum_post_target WHERE post_id=? AND status IN ('wait','failed') AND ${contentFixed}`, post.id, post.id, post.version),
    ...channels.map((c) => q(db, `INSERT INTO ieum_post_target(post_id,channel,owner,status,next_at) SELECT ?,?,?,'wait',? WHERE ${contentFixed}`, post.id, c, owner, at, post.id, post.version)),
  ]);
  ensure(saved.results.length, 409, '그사이 글이 바뀌었습니다. 바뀐 내용을 확인하고 다시 누르세요.');
}
const contentFixed = `EXISTS (SELECT 1 FROM ieum_post WHERE id=? AND version=? AND status='scheduled' AND NOT EXISTS (${contentBusy}))`;

// ── 게시: 한 번에 한 곳씩, 같은 글은 한 번만 ─────────────────────
// attempts 한 칸에 둘을 함께 센다: 한도로 기다린 횟수 × 100 + 오류 횟수. 오래 기다린 글이 첫 오류에 바로 실패하지 않게 한다.
const contentWaited = 100;
const contentImageUrl = (key, mime) => oauthIssuer + '/api/v1/post-image/' + key + (mime === 'image/png' ? '.png' : '.jpg');
async function contentPublic(db, images) {
  const until = stamp() + 7200;
  // 두 점검이 겹쳐도 먼저 정한 주소를 함께 쓴다.
  for (const x of images)
    x.public_key = (await first(db, 'UPDATE ieum_post_image SET public_key=coalesce(public_key,?),public_until=? WHERE id=? RETURNING public_key', random(), until, x.id))?.public_key;
}
async function contentPublish(env, owner) {
  const db = env.DB, now = stamp();
  const due = await first(db, `SELECT t.post_id,t.channel FROM ieum_post_target t JOIN ieum_post p ON p.id=t.post_id WHERE t.owner=? AND p.status='scheduled'
    AND p.publish_at<=? AND t.status IN ('wait','working') AND t.next_at<=? AND coalesce(t.lock_until,0)<=? ORDER BY t.next_at,t.post_id LIMIT 1`, owner, now, now, now);
  if (!due) return false;
  const { post_id: id, channel } = due, lock = now + 240;
  // 두 점검이 겹쳐도 한쪽만 맡는다. 맡은 쪽이 중간에 죽으면 4분 뒤 다시 맡는다.
  const target = await first(db, `UPDATE ieum_post_target SET status='working',lock_until=?,attempts=attempts+1 WHERE post_id=? AND channel=?
    AND status IN ('wait','working') AND coalesce(lock_until,0)<=? AND EXISTS (SELECT 1 FROM ieum_post WHERE id=post_id AND status='scheduled') RETURNING *`, lock, id, channel, now);
  if (!target) return false;
  const mark = (fields) => {
    const keys = Object.keys(fields);
    return first(db, `UPDATE ieum_post_target SET ${keys.map((k) => k + '=?').join(',')} WHERE post_id=? AND channel=? AND status='working' AND lock_until=? RETURNING post_id`,
      ...Object.values(fields), id, channel, lock);
  };
  const again = (seconds, extra = {}) => mark({ status: 'wait', lock_until: null, next_at: stamp() + seconds, ...extra });
  const stop = (status, error) => mark({ status, lock_until: null, error, ...(status === 'failed' ? { container: null } : {}) });
  let container = target.container, account;
  try {
    const post = await first(db, 'SELECT * FROM ieum_post WHERE id=?', id), images = await contentImages(db, id);
    if (post.publish_at < now - contentDay && !socialSent(container)) {
      // 오래 멈춰 있던 글을 뒤늦게 올리지 않는다.
      await stop('failed', '정한 시각이 하루 넘게 지나 올리지 않았습니다. 다시 시도를 누르면 지금 올립니다.');
      await contentFinish(db, owner, post);
      return true;
    }
    account = await socialAccount(env, owner, channel);
    if (channel !== 'facebook' && images.length) await contentPublic(db, images);
    const bucket = images.length ? libraryStorage(env) : null;
    const done = await socialSenders[channel](
      account.kind, account, { text: contentTextOf(JSON.parse(post.texts), channel), ai: !!post.ai_label },
      images.map((x) => ({ url: x.public_key && contentImageUrl(x.public_key, x.mime), mime: x.mime, alt: x.alt, bytes: () => libraryBytes(bucket, x.object_key) })),
      target,
      async (next) => {
        ensure(await mark({ container: next }), 409, '다른 점검이 이어받았습니다.');
        container = next;
      },
    );
    if (done) {
      await mark({ status: 'done', lock_until: null, error: null, done_at: stamp(), remote_id: done.remote_id ?? null, url: /^https:\/\//.test(done.url || '') ? done.url : null });
      await contentFinish(db, owner, post);
    } else await again(60, { attempts: Math.max(0, target.attempts - 1) });
  } catch (e) {
    const why = e instanceof SocialIssue ? e.why : 'retry', text = e instanceof Issue ? e.message : '게시하지 못했습니다. 다시 시도합니다.';
    if (!(e instanceof Issue)) console.error('content publish', channel, e?.stack || String(e));
    const tries = target.attempts % contentWaited, waits = Math.floor(target.attempts / contentWaited) + Number(why === 'limit');
    if (why === 'auth') await socialBroken(db, owner, channel, text);
    const last = ['auth', 'fix'].includes(why) || (why === 'limit' ? waits >= 12 : tries >= 4), reason = text.replace(/ (?:한 시간 뒤 |)다시 (?:시도|확인)합니다\.$/, '');
    // 게시 요청을 보낸 뒤 결과를 모르는 채 끝나면 '올리지 못함'이 아니다. 다시 올리면 같은 글이 두 번 올라갈 수 있어 사람에게 묻는다.
    // 보내는 사이에 계정이 바뀌었으면 새 계정으로는 확인할 수 없으니 바로 묻는다.
    const linked = socialSent(container) ? await socialRow(db, owner, channel) : null, moved = !!account && linked?.account_id !== account.id;
    if (why === 'unsure' || (socialSent(container) && (last || moved))) await stop('check', reason + ' ' + socialAsk(channel, account?.name ?? linked?.account_name));
    else if (last) await stop('failed', reason);
    else await again(why === 'limit' ? 3600 : why === 'wait' ? 60 : [60, 300, 900][tries - 1] ?? 900, { error: text, ...(why === 'limit' ? { attempts: waits * contentWaited + tries - 1 } : {}), ...(why === 'again' || (why === 'limit' && !socialSent(container)) ? { container: null } : {}) });
    await contentFinish(db, owner, { id });
  }
  return true;
}
// 모든 곳이 끝났으면 발행안을 마무리하고, 하나라도 올라갔으면 업무를 완료로 닫는다.
async function contentFinish(db, owner, { id }) {
  const now = stamp(), has = (list) => `EXISTS (SELECT 1 FROM ieum_post_target WHERE post_id=ieum_post.id AND status IN (${list}))`;
  // 올릴 곳이 하나도 없는 예약은 저장하다 끊긴 것이다. 내 확인으로 돌린다.
  const post = await first(db, `UPDATE ieum_post SET status=CASE WHEN ${has("'done'")} THEN 'done' WHEN ${has("'failed','check'")} THEN 'failed' ELSE 'review' END,updated_at=?
    WHERE id=? AND status='scheduled' AND NOT ${has("'wait','working'")} RETURNING content_id,status`, now, id);
  if (post?.status !== 'done' || !post.content_id) return;
  const job = await first(db, `UPDATE ieum_job SET closed_at=? WHERE owner=? AND id=(SELECT job_id FROM ieum_content WHERE id=?) AND final IS NOT NULL AND closed_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM ieum_job c WHERE c.owner=ieum_job.owner AND c.parent_id=ieum_job.id) RETURNING id`, now, owner, post.content_id);
  if (job) await trackProgress(db, owner, 'job', job.id, 'owner', 'closed', 'system');
}
// 메타가 그림을 가져가는 주소. 게시할 때만 두 시간 열리고, 주소는 추측할 수 없다.
async function contentPublicImage(env, req, name) {
  ensure(['GET', 'HEAD'].includes(req.method), 405);
  if (name === 'check') return json({ ok: true });
  const key = /^([a-f0-9]{40})\.(?:jpg|png)$/.exec(name)?.[1];
  ensure(key, 404);
  const row = await first(env.DB, 'SELECT * FROM ieum_post_image WHERE public_key=? AND public_until>?', key, stamp());
  ensure(row, 404);
  const bytes = await libraryBytes(libraryStorage(env), row.object_key);
  return new Response(req.method === 'HEAD' ? null : bytes,
    { headers: { ...head, 'Content-Type': row.mime, 'Content-Length': String(bytes.length), 'X-Robots-Tag': 'noindex, nofollow' } });
}

// ── 5분 점검과 요청 뒤 점검 ─────────────────────────────────────
const contentSeen = new Map();
async function contentRepeat(env, owner) {
  const db = env.DB, now = stamp(), rule = await contentRule(db, owner);
  if (!rule?.repeat || !rule.next_at || rule.next_at - rule.repeat.lead * 3600 > now) return;
  const slot = rule.next_at, next = contentSlot(rule.repeat, Math.max(slot, now));
  // 다음 차례로 먼저 넘긴 쪽만 만든다.
  const mine = await first(db, 'UPDATE ieum_content_rule SET next_at=?,problem=NULL WHERE owner=? AND next_at=? RETURNING owner', next, owner, slot);
  if (!mine || slot <= now) return;
  const busy = await first(db, `SELECT count(*) AS n FROM ieum_content c LEFT JOIN ieum_post p ON p.content_id=c.id LEFT JOIN ieum_job j ON j.id=c.job_id
    WHERE c.owner=? AND c.cancelled_at IS NULL AND j.closed_at IS NULL AND coalesce(p.status,'uploaded') IN ('uploaded','review')`, owner);
  try {
    ensure(busy.n < 3, 409, '확인을 기다리는 콘텐츠가 3건이라 새로 만들지 않았습니다. 먼저 승인하거나 취소하세요.');
    await contentStart(env, owner, { request_id: 'content-' + slot, publish_at: slot });
  } catch (e) {
    await run(db, 'UPDATE ieum_content_rule SET problem=? WHERE owner=?', contentKst(slot) + ' 게시분: ' + (e instanceof Issue ? e.message : '만들지 못했습니다.'), owner);
  }
}
async function contentReact(env, owner) {
  const db = env.DB, now = stamp();
  // 하루 뒤와 사흘 뒤, 두 번 읽는다.
  const t = await first(db, `SELECT * FROM ieum_post_target WHERE owner=? AND status='done' AND remote_id IS NOT NULL AND done_at>?
    AND ((reaction_at IS NULL AND done_at<=?) OR (reaction_at<done_at+? AND done_at<=?)) ORDER BY done_at LIMIT 1`,
  owner, now - 14 * contentDay, now - contentDay, 3 * contentDay, now - 3 * contentDay);
  if (!t) return;
  await run(db, 'UPDATE ieum_post_target SET reaction_at=? WHERE post_id=? AND channel=?', now, t.post_id, t.channel);
  const got = await socialReaction(env, owner, t.channel, t.remote_id).catch(() => null);
  if (got) await run(db, 'UPDATE ieum_post_target SET reaction=? WHERE post_id=? AND channel=?', JSON.stringify(got), t.post_id, t.channel);
}
async function contentTick(env, owner, force = false) {
  const db = env.DB, now = stamp();
  if (!force && now - (contentSeen.get(owner) || 0) < 30) return;
  contentSeen.set(owner, now);
  await contentSafe(async () => {
    if (await roomPause(db, owner)) return;
    const quiet = (f) => f().catch((e) => console.warn('Content step skipped', e?.message));
    await quiet(() => contentPhotos(env, owner));
    await quiet(() => contentSettle(env, owner));
    const stray = await first(db, `SELECT id FROM ieum_post p WHERE owner=? AND status='scheduled'
      AND NOT EXISTS (SELECT 1 FROM ieum_post_target WHERE post_id=p.id AND status IN ('wait','working')) LIMIT 1`, owner);
    if (stray) await quiet(() => contentFinish(db, owner, stray));
    // 게시는 한 번에 한 곳만. 다음 곳은 다음 점검에서 이어 간다(요청 한 번의 일을 작게 둔다).
    if (await contentPublish(env, owner)) return;
    await quiet(() => contentRepeat(env, owner));
    const old = await first(db, 'SELECT * FROM ieum_social WHERE owner=? AND token_box IS NOT NULL AND refreshed_at<=? ORDER BY refreshed_at LIMIT 1', owner, now - 7 * contentDay);
    if (old) await quiet(() => socialRefresh(env, old));
    else await quiet(() => contentReact(env, owner));
  }, null);
}
// 휴대폰 알림: 끊긴 연결, 승인할 글, 올리지 못한 글, 올린 글. 한국 시간 오전 9시~오후 9시에 한 번씩만.
async function contentPush(env, owner) {
  const db = env.DB, now = stamp(), hour = Math.floor(((now + 32400) % contentDay) / 3600);
  if (hour < 9 || hour >= 21 || !(await first(db, 'SELECT 1 AS y FROM ieum_push_sub WHERE owner=? AND fails<5', owner))) return;
  // 연결은 끊길 때마다 한 번: 다시 연결하면 connected_at이 바뀐다.
  const rows = await all(db, `SELECT 'content:link:'||channel||':'||account_id||':'||coalesce(connected_at,0) AS k,'게시 계정 연결이 끊겼습니다' AS title,channel AS name FROM ieum_social
      WHERE owner=? AND problem IS NOT NULL
    UNION ALL SELECT 'content:'||p.id||':review:'||coalesce(c.job_id,0),'승인할 글이 있습니다',coalesce(c.title,'직접 쓴 글') FROM ieum_post p JOIN ieum_content c ON c.id=p.content_id
      WHERE p.owner=? AND p.status='review'
    UNION ALL SELECT 'content:'||t.post_id||':'||t.channel||':'||t.status||':'||t.next_at,CASE t.status WHEN 'done' THEN '글을 올렸습니다' ELSE '올리지 못한 글이 있습니다' END,t.channel
      FROM ieum_post_target t WHERE t.owner=? AND (t.status IN ('failed','check') OR (t.status='done' AND t.done_at>?))`, owner, owner, owner, now - contentDay);
  await pushOnce(db, owner, rows, (r) => r.k, async (news) => {
    // 이름은 제목과 같은 일만 적는다. 다른 알림의 계정까지 끊긴 것처럼 보이면 안 된다.
    const same = news.filter((r) => r.title === news[0].title), rest = news.length - Math.min(same.length, 3);
    return (await ownerPush(db, owner, '이음 · ' + news[0].title, same.slice(0, 3).map((r) => socialKinds[r.name]?.name ?? r.name).join(', ') + (rest ? ' 외 ' + rest + '건' : '') + '. 콘텐츠에서 확인하세요.')) ? [] : news;
  });
}
async function contentCron(env) {
  const db = env.DB;
  const owners = await contentSafe(() => all(db, `SELECT owner FROM ieum_social WHERE token_box IS NOT NULL UNION SELECT owner FROM ieum_content_rule
    UNION SELECT owner FROM ieum_content WHERE cancelled_at IS NULL LIMIT 20`), []);
  for (const { owner } of owners) {
    await contentTick(env, owner, true);
    if (!(await roomPause(db, owner))) await contentPush(env, owner);
  }
}

// ── 소유자 화면 ───────────────────────────────────────────────
function contentSteps(c) {
  if (!c.flow) return [{ role: 'pickle', state: c.plan_cancelled ? 'stopped' : 'now', label: '배정' }];
  const flow = JSON.parse(c.flow), at = flow.active ? flow.sequence.indexOf(flow.active) : flow.sequence.length;
  return [{ role: 'pickle', state: 'done', label: '배정' }, ...flow.sequence.map((role, i) => ({
    role,
    state: i < at ? 'done' : i > at ? 'next' : flow.blocked ? 'blocked' : 'now',
    label: role === 'pickle' ? '확인' : role === 'muse' ? '글 업로드' : '조사·기획',
  }))];
}
async function contentOverview(env, owner) {
  const db = env.DB, senv = socialEnv(env, 'instagram');
  const [accounts, rule, reach, off] = [await socialList(db, owner), await contentRule(db, owner), await deliverableReach(db, owner), await roleOffList(db, owner)];
  const contents = await all(db, `SELECT c.id,c.title,c.body,c.job_id,c.created_at,j.flow,j.closed_at,pr.cancelled_at AS plan_cancelled,p.id AS post_id,p.status AS post_status
    FROM ieum_content c LEFT JOIN ieum_job j ON j.owner=c.owner AND j.id=c.job_id LEFT JOIN ieum_plan_request pr ON pr.owner=c.owner AND pr.request_id=c.request_id
    LEFT JOIN ieum_post p ON p.content_id=c.id WHERE c.owner=? AND c.cancelled_at IS NULL ORDER BY c.id DESC LIMIT 20`, owner);
  const posts = await all(db, `SELECT p.*,c.title,c.body,c.job_id,substr(j.final,1,601) AS checked FROM ieum_post p LEFT JOIN ieum_content c ON c.id=p.content_id
    LEFT JOIN ieum_job j ON j.owner=p.owner AND j.id=c.job_id WHERE p.owner=? AND p.status<>'cancelled'
    ORDER BY CASE WHEN EXISTS (SELECT 1 FROM ieum_post_target WHERE post_id=p.id AND status='check') THEN 0 WHEN p.status='done' THEN 2 ELSE 1 END,p.id DESC LIMIT 30`, owner);
  const ids = JSON.stringify(posts.map((p) => p.id));
  const images = await all(db, 'SELECT id,post_id,mime,size,width,height,alt FROM ieum_post_image WHERE post_id IN (SELECT value FROM json_each(?)) ORDER BY position,id', ids);
  const targets = await all(db, 'SELECT post_id,channel,status,url,error,done_at,next_at,reaction FROM ieum_post_target WHERE post_id IN (SELECT value FROM json_each(?))', ids);
  return {
    now: stamp(),
    accounts,
    key_ready: driveHasKey(senv),
    limits: Object.fromEntries(socialChannels.map((c) => [c, { text: contentLimits[c].text, hint: contentLimits[c].hint }])),
    rule,
    missing: ['pickle', 'muse'].filter((r) => !reach.includes(r) || off.includes(r)),
    contents: contents.filter((c) => !c.closed_at && !['scheduled', 'done', 'failed', 'cancelled', 'review'].includes(c.post_status)).map((c) => {
      const body = JSON.parse(c.body);
      return { id: c.id, title: c.title, job_id: c.job_id, channels: body.channels, mode: body.mode, publish_at: body.publish_at, created_at: c.created_at,
        stopped: !!c.plan_cancelled, steps: contentSteps(c) };
    }),
    posts: posts.filter((p) => p.status !== 'uploaded').map((p) => {
      const own = images.filter((x) => x.post_id === p.id).map(({ post_id, ...x }) => x), body = p.body ? JSON.parse(p.body) : null;
      const { version, texts, ai_label, note, checks } = contentPostView(p, own, null);
      return { id: p.id, content_id: p.content_id, job_id: p.job_id ?? null, title: p.title ?? '직접 쓴 글', status: p.status, author: p.author, version, texts,
        channels: JSON.parse(p.channels), images: own, ai_label, note, checked: p.checked ?? null, checks, publish_at: p.publish_at ?? body?.publish_at ?? null, approved_by: p.approved_by,
        targets: targets.filter((t) => t.post_id === p.id).map(({ post_id, ...t }) => ({ ...t, reaction: t.reaction ? JSON.parse(t.reaction) : null })) };
    }),
  };
}
// 내가 고친 글을 저장한다. id가 없으면 새 글(비서를 거치지 않고 직접 올리기).
async function contentSave(env, owner, data) {
  const db = env.DB, now = stamp(), texts = contentTexts(data.texts && typeof data.texts === 'object' ? data.texts : {}), channels = contentChannels(data.channels);
  ensure(typeof data.ai_label === 'boolean', 400);
  if (data.id === undefined) {
    const made = await first(db, `INSERT INTO ieum_post(owner,author,status,texts,channels,ai_label,created_at,updated_at) VALUES(?,'owner','review',?,?,?,?,?) RETURNING id,version`,
      owner, JSON.stringify(texts), JSON.stringify(channels), Number(data.ai_label), now, now);
    return { ok: true, id: made.id, version: made.version };
  }
  const post = await contentPostRow(db, owner, data.id), images = await contentImages(db, post.id);
  // 내가 사진을 뺐으면 지금까지 온 사진은 본 것이다.
  // images: 남길 사진을 올릴 순서대로 [{ id, alt }]
  const keep = data.images === undefined ? images.map(({ id, alt }) => ({ id, alt })) : data.images;
  ensure(Array.isArray(keep) && keep.length <= 10 && new Set(keep.map((x) => x?.id)).size === keep.length && keep.every((x) => images.some((i) => i.id === x?.id)), 400, '사진 목록을 확인하세요.');
  const saved = await first(db, `UPDATE ieum_post SET texts=?,channels=?,ai_label=?,version=version+1,updated_at=? WHERE id=? AND version=? AND status='review' RETURNING id,version`,
    JSON.stringify(texts), JSON.stringify(channels), Number(data.ai_label), keep.length < images.length ? now + 1 : now, post.id, data.version);
  ensure(saved, 409, '그사이 글이 바뀌었습니다. 새로고침한 뒤 다시 고치세요.');
  const gone = images.filter((x) => !keep.some((k) => k.id === x.id));
  await db.batch([
    ...gone.map((x) => q(db, 'DELETE FROM ieum_post_image WHERE id=?', x.id)),
    ...keep.map((x, i) => q(db, 'UPDATE ieum_post_image SET position=?,alt=? WHERE id=?', i, contentLine(x.alt, 1000, '사진 설명') || null, x.id)),
  ].concat(gone.length || keep.length ? [] : [q(db, 'SELECT 1')]));
  if (gone.length) await contentForget(env, gone);
  return { ok: true, id: saved.id, version: saved.version };
}
async function contentAction(env, req, owner, data) {
  const db = env.DB, now = stamp(), user = { owner, role: 'owner' };
  const { action } = data;
  if (action === 'overview') return contentOverview(env, owner);
  if (action === 'account') {
    const out = await socialAction(env, owner, data);
    // 연결은 올릴 계정이 정해졌을 때만 적는다. 확인 전에는 아직 올릴 수 없다.
    if (data.op === 'off' || (['paste', 'page'].includes(data.op) && out.channels.find((c) => c.channel === data.channel)?.connected)) await securityLog(db, owner, data.op === 'off' ? 'social_off' : 'social_on', req, { channel: data.channel });
    return out;
  }
  if (action === 'rule') { await contentRuleSave(env, owner, data, req); return { ok: true }; }
  if (action === 'start') return contentStart(env, owner, data);
  if (action === 'save') return contentSave(env, owner, data);
  if (action === 'drop') {
    // 만드는 중인 콘텐츠 그만두기. 배정 전이면 요청을 거두고, 진행 중이면 업무를 닫는다.
    ensure(Number.isSafeInteger(data.id) && data.id > 0, 400);
    // 화면을 보는 사이 피클이 예약했을 수도 있다. 예약은 함께 거두고, 이미 올리는 중이면 그만두지 않는다.
    const made = await first(db, `UPDATE ieum_post SET status='cancelled',updated_at=? WHERE owner=? AND content_id=? AND status IN ('uploaded','review','scheduled','failed') AND NOT EXISTS (${contentBusy}) RETURNING id`, now, owner, data.id);
    ensure(made || !(await first(db, "SELECT 1 AS y FROM ieum_post WHERE owner=? AND content_id=? AND status<>'cancelled'", owner, data.id)), 409, '이미 올리고 있거나 올린 글입니다. 새로고침한 뒤 확인하세요.');
    const c = await first(db, 'UPDATE ieum_content SET cancelled_at=? WHERE owner=? AND id=? AND cancelled_at IS NULL RETURNING *', now, owner, data.id);
    ensure(c, 404, '이미 그만둔 콘텐츠입니다.');
    await run(db, 'UPDATE ieum_plan_request SET cancelled_at=? WHERE owner=? AND request_id=? AND job_id IS NULL AND cancelled_at IS NULL', now, owner, c.request_id);
    if (c.job_id) await careClose(db, owner, c.job_id, true).catch(() => {});
    return { ok: true };
  }
  const post = await contentPostRow(db, owner, data.id);
  if (action === 'approve') {
    const at = contentWhen(data.publish_at);
    ensure(!at || at > now - 300, 400, '지난 시각입니다. 지금 올리려면 게시할 시각을 비우세요.');
    const images = await contentImages(db, post.id);
    ensure(post.version === data.version, 409, '그사이 글이 바뀌었습니다. 바뀐 내용을 확인하고 다시 누르세요.');
    ensure(['review', 'scheduled'].includes(post.status), 409, '승인할 수 있는 글이 아닙니다. 새로고침하세요.');
    const why = await contentReady(db, owner, post, images);
    ensure(!why, 409, why);
    ensure(!(await contentStarted(db, post.id)), 409, '이미 올리고 있는 글입니다.');
    await contentSchedule(db, owner, post, Math.max(now, at || 0), 'owner');
    return { ok: true };
  }
  if (action === 'hold') {
    // 예약했거나 메타가 거절한 글을 승인 전으로 되돌려 고친다.
    ensure(!(await contentStarted(db, post.id)), 409, '이미 올리고 있는 글이라 멈출 수 없습니다.');
    const held = await first(db, `UPDATE ieum_post SET status='review',version=version+1,updated_at=? WHERE id=? AND status IN ('scheduled','failed') AND NOT EXISTS (${contentBusy}) RETURNING id`, now, post.id);
    ensure(held, 409, '이미 올리고 있거나 고칠 수 있는 글이 아닙니다. 새로고침하세요.');
    await contentUnschedule(db, post.id);
    await contentMine(db, post);
    return { ok: true };
  }
  if (action === 'remove') {
    ensure(!(await contentStarted(db, post.id)), 409, '이미 올라간 글은 인스타그램·페이스북·쓰레드에서 직접 지우세요.');
    await contentCancel(db, owner, post);
    return { ok: true };
  }
  if (action === 'skip') {
    // 올리지 못했거나 아직 올리지 않은 곳만 그만둔다. 남은 곳이 없으면 콘텐츠를 끝낸다.
    ensure(socialChannels.includes(data.channel), 400);
    const gone = await first(db, "DELETE FROM ieum_post_target WHERE post_id=? AND channel=? AND (status='failed' OR (status='wait' AND coalesce(container,'') NOT LIKE 'sent:%')) RETURNING channel", post.id, data.channel);
    ensure(gone, 409, '이미 처리했습니다. 새로고침하세요.');
    if (await first(db, 'SELECT 1 AS y FROM ieum_post_target WHERE post_id=? LIMIT 1', post.id)) {
      // 남은 곳을 멈추고 고친 뒤 다시 승인해도 그만둔 곳은 되살아나지 않는다.
      await run(db, 'UPDATE ieum_post SET channels=(SELECT json_group_array(value) FROM json_each(ieum_post.channels) WHERE value<>?),version=version+1 WHERE id=?', data.channel, post.id);
      await contentFinish(db, owner, post);
    }
    else await contentCancel(db, owner, post);
    return { ok: true };
  }
  if (action === 'revise') {
    // 뮤즈에게 고쳐 달라고 한다. 원래 결과는 두고 이어지는 업무를 만든다.
    ensure(post.content_id, 409, '직접 쓴 글은 화면에서 고치세요.');
    ensure(post.status === 'review' && post.version === data.version, 409, '승인을 기다리는 글만 수정을 요청할 수 있습니다. 새로고침하세요.');
    const content = await first(db, 'SELECT * FROM ieum_content WHERE id=?', post.content_id);
    await ensureRolesOn(db, owner, ['muse']);
    const feedback = contentLine(data.feedback, 1000, '고칠 점');
    ensure(feedback, 400, '고칠 점을 적어 주세요. 예: 첫 문장을 더 짧게');
    await contentMine(db, post);
    // 업무함에서 완료를 확정했더라도 이어서 고칠 수 있게 다시 연다.
    await run(db, 'UPDATE ieum_job SET closed_at=NULL WHERE owner=? AND id=? AND final IS NOT NULL', owner, content.job_id);
    const made = await reviewFinal(db, user, { id: content.job_id, action: 'followup', roles: ['muse'], workflow: 'sequential',
      feedback: '고칠 점: ' + feedback + '\n\n지금 올라온 글과 사진은 ieum_post {"op":"get","id":이 업무번호}로 보고, 고친 글을 ieum_post {"op":"upload"}로 다시 올린 뒤 ieum_submit으로 제출하세요. 게시는 이음 서버가 합니다.' });
    return { ok: true, job_id: made.followup_id };
  }
  if (action === 'retry' || action === 'resolve') {
    ensure(socialChannels.includes(data.channel), 400);
    const posted = action === 'resolve' && data.posted === true, from = action === 'resolve' ? 'check' : 'failed';
    // 글을 먼저 바꾼다. 옛 화면에서 누른 것이면 두 문장 모두 아무것도 바꾸지 않는다.
    const [, t] = await db.batch([
      q(db, `UPDATE ieum_post SET status='scheduled',publish_at=?,updated_at=? WHERE id=? AND status IN ('done','failed','scheduled')
        AND EXISTS (SELECT 1 FROM ieum_post_target t WHERE t.post_id=ieum_post.id AND t.channel=? AND t.status=?)`, now, now, post.id, data.channel, from),
      q(db, `UPDATE ieum_post_target SET status=?,next_at=?,lock_until=NULL,attempts=0,error=NULL,container=NULL,done_at=? WHERE post_id=? AND channel=? AND status=?
        AND EXISTS (SELECT 1 FROM ieum_post WHERE id=post_id AND status IN ('done','failed','scheduled')) RETURNING channel`,
      posted ? 'done' : 'wait', now, posted ? now : null, post.id, data.channel, from),
    ]);
    ensure(t.results.length, 409, '이미 처리했습니다. 새로고침하세요.');
    await contentFinish(db, owner, post);
    return { ok: true };
  }
  throw new Issue(400, '요청을 확인하세요.');
}
// 올리지 않기로 한 글과 그 콘텐츠·업무를 끝낸다.
async function contentCancel(db, owner, post) {
  const now = stamp();
  const ended = await first(db, `UPDATE ieum_post SET status='cancelled',updated_at=? WHERE id=? AND status IN ('review','scheduled','failed') AND NOT EXISTS (${contentBusy}) RETURNING id`, now, post.id);
  ensure(ended, 409, '이미 올리고 있거나 끝난 글입니다. 새로고침하세요.');
  if (!post.content_id) return;
  await run(db, 'UPDATE ieum_content SET cancelled_at=? WHERE id=? AND cancelled_at IS NULL', now, post.content_id);
  await run(db, 'UPDATE ieum_job SET closed_at=? WHERE owner=? AND id=(SELECT job_id FROM ieum_content WHERE id=?) AND closed_at IS NULL', now, owner, post.content_id);
}
// 예약을 푼다. 올린 곳의 기록은 남긴다.
const contentUnschedule = (db, post) => run(db, "DELETE FROM ieum_post_target WHERE post_id=? AND status IN ('wait','failed')", post);
// 내가 손댄 글은 끝까지 내가 확인한다(승인 없이 올리기를 켜 두었어도).
const contentMine = (db, post) => run(db, "UPDATE ieum_content SET body=json_set(body,'$.mode','review') WHERE id=?", post.content_id ?? 0);
const contentStarted = (db, post) => first(db, `SELECT 1 AS y FROM ieum_post WHERE id=? AND EXISTS (${contentBusy})`, post);
// 수정 요청으로 이어진 새 업무를 콘텐츠에 잇고, 발행안을 다시 '피클 확인 전'으로 둔다(업무함에서 요청해도 같다).
async function contentRelink(db, owner, job, child) {
  await contentSafe(async () => {
    const c = await contentOfJob(db, owner, job);
    if (!c) return;
    const post = await first(db, 'SELECT id FROM ieum_post WHERE content_id=?', c.id);
    // 올리는 중이거나 올린 글은 되돌릴 수 없다. 새 업무는 콘텐츠와 따로 이어진다.
    if (post && !(await contentReturned(db, owner, job))) return;
    await contentMine(db, { content_id: c.id });
    await run(db, 'UPDATE ieum_content SET job_id=? WHERE id=? AND job_id=?', child, c.id, job);
  }, null);
}
// GET /api/content/image?id=… 미리보기 · POST /api/content/image?post=…&version=…[&replace=…] 내 사진 올리기(본문이 파일)
async function contentImageEndpoint(req, env, url) {
  const { owner } = viewer(req), db = env.DB, p = url.searchParams, bucket = libraryStorage(env);
  const number = (key) => (/^[1-9]\d{0,14}$/.test(p.get(key) || '') ? Number(p.get(key)) : null);
  if (req.method === 'GET') {
    const row = await first(db, 'SELECT * FROM ieum_post_image WHERE owner=? AND id=?', owner, number('id') ?? 0);
    ensure(row, 404);
    return new Response(await libraryBytes(bucket, row.object_key), { headers: { ...head, 'Content-Type': row.mime } });
  }
  ensure(req.method === 'POST', 405);
  ensure(req.headers.get('origin') === url.origin, 403, '요청 출처를 확인하세요.');
  const post = await contentPostRow(db, owner, number('post')), images = await contentImages(db, post.id), replace = number('replace');
  ensure(post.status === 'review' && post.version === number('version'), 409, '그사이 글이 바뀌었습니다. 새로고침한 뒤 다시 하세요.');
  const old = replace && images.find((x) => x.id === replace);
  ensure(!replace || old, 404, '바꿀 사진을 찾을 수 없습니다.');
  ensure(old || images.length < 10, 400, '사진은 10장까지 올릴 수 있습니다.');
  const bytes = await deliverableBody(req, contentLimits.instagram.bytes), info = contentImageInfo(bytes);
  ensure(info && ['image/jpeg', 'image/png'].includes(info.mime), 415, 'jpg나 png 사진만 올릴 수 있습니다.');
  const key = 'content/' + random() + random();
  await bucket.put(key, bytes);
  const saved = await first(db, "UPDATE ieum_post SET version=version+1,updated_at=? WHERE id=? AND version=? AND status='review' RETURNING version", stamp(), post.id, post.version);
  if (!saved) {
    await libraryCleanup(bucket, [key]);
    throw new Issue(409, '그사이 글이 바뀌었습니다. 새로고침한 뒤 다시 하세요.');
  }
  // 바꿔 넣기(replace)는 승인할 때 화면이 형식과 비율을 맞춘 것이다. 업무 사진이면 번호를 이어, 내가 넣은 사진과 섞이지 않게 한다.
  const row = { file_id: old?.file_id, object_key: key, size: bytes.length, ...info, alt: old?.alt ?? null };
  await db.batch([...(old ? [q(db, 'DELETE FROM ieum_post_image WHERE id=?', old.id)] : []),
    contentImageAdd(db, owner, post.id, row, old ? old.position : images.length ? images.at(-1).position + 1 : 0)]);
  if (old) await contentForget(env, [old]);
  return json({ ok: true, version: saved.version });
}
// 업무함 첫 화면에 보여 줄 숫자: 승인할 글 · 올리지 못한 글
const contentWaiting = (db, owner) => contentSafe(async () => {
  const r = await first(db, `SELECT (SELECT count(*) FROM ieum_post p WHERE p.owner=? AND p.status='review' AND p.content_id IS NOT NULL) AS review,
    (SELECT count(DISTINCT t.post_id) FROM ieum_post_target t JOIN ieum_post p ON p.id=t.post_id WHERE t.owner=? AND t.status IN ('failed','check') AND p.status<>'cancelled') AS problem`, owner, owner);
  return r.review || r.problem ? r : null;
}, null);
