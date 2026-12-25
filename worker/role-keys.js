// 비서 키의 두 자리.
//                조회 키(irp_…)                    연결 키(ieum_…)
//   PC 연결 도구  ieum_rest_poll                     ieum_role_key kind='mcp'
//   앱            ieum_role_key kind='rest'          ieum_link.mcp_hash
// 한쪽을 새로 만들어도 다른 쪽은 그대로다. 예: PC를 다시 연결해도 피클 앱에 넣어 둔 조회 키는 계속 된다.
// 멈춘 키는 이유와 시각만 남겨(retired_*) 401에 알려 준다.
const keyColumns = 'owner,role,digest,revision,issued_at,last_test,last_poll,previous_poll,polls,last_ready,grace';
const keyUsed = 'max(issued_at,coalesce(last_poll,0),coalesce(last_test,0),coalesce(grace,0))';
// 살아 있는 조회 키 모두. slot: 'pc' | 'app', used: 마지막으로 쓴 때(60일이 지나면 멈춘다)
const restKeys = `(SELECT ${keyColumns},${keyUsed} AS used,'pc' AS slot FROM ieum_rest_poll
  UNION ALL SELECT ${keyColumns},${keyUsed},'app' FROM ieum_role_key WHERE kind='rest' AND retired_at IS NULL)`;
// 살아 있는 연결 키 모두
const mcpKeys = `(SELECT owner,role,mcp_hash,max(coalesce(mcp_seen,0),coalesce(mcp_issued,0),coalesce(mcp_grace,0)) AS used FROM ieum_link WHERE mcp_hash IS NOT NULL
  UNION ALL SELECT owner,role,digest,max(issued_at,coalesce(seen,0),coalesce(grace,0)) FROM ieum_role_key WHERE kind='mcp' AND retired_at IS NULL)`;
// PC에 준 키의 개정 번호는 0 여덟 개로 시작한다. 그 전 버전이 만든 키는 PC가 그 키로 보고하거나 조회한 적이 있는지로 가린다.
// 다음 여덟 자리는 연결할 때 PC가 밝힌 이름의 표시다. PC는 키 하나로만 보고하므로, 나머지 키가 어느 PC의 것인지 이것으로 안다.
const pcTag = async (host) => (host ? (await hash(host)).slice(0, 8) : '00000000');
const pcRevision = async (host) => '00000000' + (await pcTag(host)) + random().slice(16);
const pcTagOf = (revision) => /^0{8}(?!0{8})([a-f0-9]{8})/.exec(revision || '')?.[1] ?? null;
const pcMade = (p) => `(${p}.revision LIKE '00000000%' OR EXISTS(SELECT 1 FROM ieum_connect_device d, json_each(d.keys) k
  WHERE d.owner=${p}.owner AND k.value=${p}.revision))`;
// PC 자리(ieum_rest_poll)의 앞 버전 키까지 가린다. 앞 버전의 PC 연결은 비서 여럿의 조회 키와 연결 키를 한꺼번에 만들었으므로,
// 같은 순간에 만든 다른 키가 있으면 PC 것이다. 앱 키는 사람이 하나씩 만들어 겹치지 않는다.
const pcPoll = (p) => `(${pcMade(p)} OR EXISTS(SELECT 1 FROM (SELECT owner,role,'mcp' AS kind,mcp_issued AS at FROM ieum_link
  UNION ALL SELECT owner,role,kind,issued_at FROM ieum_role_key UNION ALL SELECT owner,role,'rest',issued_at FROM ieum_rest_poll) o
  WHERE o.owner=${p}.owner AND o.at=${p}.issued_at AND (o.kind='mcp' OR o.role!=${p}.role)))`;
// 옛 자리의 키를 옮기거나 멈춘 기록으로 남기는 문장. where는 p(ieum_rest_poll) 또는 l(ieum_link)를 쓴다.
const keepAppRest = (db, where, ...args) => q(db, `INSERT INTO ieum_role_key(${keyColumns},kind)
  SELECT ${keyColumns},'rest' FROM ieum_rest_poll p WHERE ${where} AND NOT ${pcPoll('p')}
  AND NOT EXISTS(SELECT 1 FROM ieum_role_key a WHERE a.owner=p.owner AND a.role=p.role AND a.kind='rest' AND a.retired_at IS NULL)`, ...args);
const retireRest = (db, by, at, where, ...args) => q(db, `INSERT OR IGNORE INTO ieum_role_key(${keyColumns},kind,retired_at,retired_by)
  SELECT ${keyColumns},'rest',?,? FROM ieum_rest_poll p WHERE ${where}`, at, by, ...args);
const retireMcp = (db, by, at, where, ...args) => q(db, `INSERT OR IGNORE INTO ieum_role_key(digest,owner,role,kind,issued_at,seen,retired_at,retired_by)
  SELECT mcp_hash,owner,role,'mcp',coalesce(mcp_issued,0),NULL,?,? FROM ieum_link l WHERE mcp_hash IS NOT NULL AND ${where}`, at, by, ...args);
const retireSlot = (db, kind, by, at, where, ...args) => q(db, `UPDATE ieum_role_key SET retired_at=?,retired_by=?,seen=NULL
  WHERE kind=? AND retired_at IS NULL AND ${where} RETURNING role`, at, by, kind, ...args);
// 앞 버전은 PC의 연결 키를 ieum_link에 두었다. 조회 키와 같은 순간에 만들어졌으면 PC 것이다.
const pcMcpInLink = `EXISTS(SELECT 1 FROM ieum_rest_poll p WHERE p.owner=l.owner AND p.role=l.role AND p.issued_at=l.mcp_issued)`;
// PC 자리의 살아 있는 키 모두. link: 앞 버전이 앱 자리(ieum_link)에 둔 PC의 연결 키. 함께 받은 조회 키와 만든 때가 같다.
// 앞 버전으로 되돌릴 때 옮긴 키도(scripts/pc-update.mjs KEYS_BACK) 여기에 있다. 이 버전이 준 조회 키인데 짝이 되는 연결 키가 새 표에 없으면 그것이다.
const pcSlotKeys = `(SELECT 'poll' AS kind,owner,role,revision,issued_at,${keyUsed} AS used FROM ieum_rest_poll
  UNION ALL SELECT 'mcp',owner,role,revision,issued_at,max(issued_at,coalesce(seen,0),coalesce(grace,0)) FROM ieum_role_key WHERE kind='mcp' AND retired_at IS NULL
  UNION ALL SELECT 'link',l.owner,l.role,p.revision,l.mcp_issued,max(l.mcp_issued,coalesce(l.mcp_seen,0),coalesce(l.mcp_grace,0)) FROM ieum_link l
    JOIN (SELECT owner,role,revision,issued_at FROM ieum_rest_poll UNION ALL
      SELECT owner,role,revision,issued_at FROM ieum_role_key WHERE kind='rest' AND retired_by='pc') p
    ON p.owner=l.owner AND p.role=l.role AND p.issued_at=l.mcp_issued AND (p.revision NOT LIKE '00000000%'
      OR NOT EXISTS(SELECT 1 FROM ieum_role_key m WHERE m.owner=l.owner AND m.role=l.role AND m.kind='mcp' AND m.revision=p.revision)) WHERE l.mcp_hash IS NOT NULL)`;
// 같은 PC에 준 키인가(같은 비서)
const samePc = (a, b) => a.issued_at === b.issued_at || a.revision === b.revision || (!!pcTagOf(a.revision) && pcTagOf(a.revision) === pcTagOf(b.revision));
// 하루 넘게 쓰지 않은 키만 다룬다: 만료(60일)를 늦추는 데는 하루 한 번이면 되고, 이미 만료된 키는 되살리지 않는다.
const pcKeysDue = 'used<=? AND used>?', pcKeysDueArgs = (now) => [now - 86400, now - linkIdle];
async function keepPcKeys(db, owner, keys, now) {
  if (!keys.length) return;
  const text = {
    poll: 'UPDATE ieum_rest_poll SET grace=? WHERE owner=? AND role=? AND issued_at=?',
    mcp: "UPDATE ieum_role_key SET grace=? WHERE owner=? AND role=? AND issued_at=? AND kind='mcp' AND retired_at IS NULL",
    link: 'UPDATE ieum_link SET mcp_grace=? WHERE owner=? AND role=? AND mcp_issued=? AND mcp_hash IS NOT NULL',
  };
  await db.batch(keys.map((k) => q(db, text[k.kind], now, owner, k.role, k.issued_at)));
}

const keyWhy = {
  pc: ['key_replaced', 'PC 연결 도구를 다시 연결할 때 새 키로 바뀌었습니다.'],
  issue: ['key_replaced', '협업실에서 새 키를 만들 때 바뀌었습니다.'],
  off: ['key_off', '협업실에서 해제했습니다.'],
  device: ['key_off', 'PC 연결을 끊을 때 함께 멈췄습니다.'],
};
const keyTime = (t) => new Date(t * 1000).toLocaleString('ko-KR',
  { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const keyNextStep = (kind, role, by, site) => {
  const name = roleNames[role];
  // 멈춘 키가 어느 자리의 것인지에 따라 할 일이 다르다. PC 자리의 키는 PC에서 다시 연결해야 돌아온다.
  if (kind === 'mcp' && (by === 'pc' || by === 'device'))
    return `PC 연결 도구에 넣어 준 ${name} 키입니다. 그 PC의 연결 도구에서 ‘다시 연결’을 누르세요. 이 키를 앱에 따로 넣었다면 협업 운영 → 비서 연결 → ${name}에서 연결 키를 새로 만들어 바꾸세요.`;
  if (kind === 'mcp' && by === 'issue')
    return `앱에 저장된 ${name} 키를 그때 만든 새 키로 바꾸세요. 새 키를 모르면 협업 운영 → 비서 연결 → ${name}에서 다시 만드세요.`;
  if (kind === 'mcp') return `협업 운영 → 비서 연결${name ? ' → ' + name : ''}에서 연결 키를 새로 만들어 앱에 저장된 키를 바꾸세요. PC 연결 도구라면 ‘다시 연결’을 누르세요.`;
  // 피클은 키 없이 들어오는 길이 먼저다. 새 키는 맨 끝에, 꼭 필요할 때만
  if (role === 'pickle') return `피클 전용 브라우저에서 ${site}/agent#automation 을 열고 ‘연결 시험’을 누르세요. 키는 필요 없습니다. 안 되면 사용자에게 ‘피클 고치기’를 부탁하세요: ${site}/room#connect-pickle-fix · 키가 꼭 필요할 때만 사용자에게 새 키를 부탁하세요: ${site}/room#operations-pickle-key`;
  return `협업 운영 → 비서 연결${name ? ' → ' + name : ''}에서 새 키를 만들어 저장된 키를 바꾸세요. ` +
    (name ? `바로 열기: ${site}/room#operations-${role}-key (만든 키는 다시 볼 수 없어 새로 만듭니다). ` : '') +
    keyFree(role, site) + 'PC 연결 도구라면 ‘다시 연결’을 누르세요.';
};
// 키 없이 이어 가는 길. 비서가 읽는 글이라 스스로 할 수 있는 일을 먼저, 안 되면 사용자에게 부탁할 것을 적는다.
// /role-api/pickle/check 는 직접 열면 막히므로(worker/rest-poll.js restPickle) 피클에게는 그 단추가 있는 화면을 알려 준다
const keyFree = (role, site) => role === 'dots' ? 'ChatGPT로만 쓰면 키는 필요 없습니다. '
    : ['duet', 'gemini', 'grok'].includes(role) ? `앱에서 바로 쓰면 키 대신 앱의 이음을 다시 연결해도 됩니다: ${site}/room#connect-${role} · ` : '';
// 이음에 없는 키로 비서 주소를 부른 곳. 바뀐 키의 기록을 남기지 않던 1.33.0까지의 키이거나 잘못 붙여 넣은 키다.
// 예) PC를 다시 연결해 바뀐 피클 키를 앱이 5분마다 보냄. 협업실이 모르면 피클이 쉬는 까닭을 아무도 모른다.
// 누구나 부를 수 있는 주소라 비서마다 세 줄까지, 1분에 한 번만 남기고, 같은 키가 다시 와야 알린다(staleKeys).
// 세 줄이 차면 한 번만 온 키부터 지운다. 모르는 사람의 한 번이 진짜 옛 키의 기록을 밀어내지 못한다.
// 그 비서를 연결했거나 키를 만든 사람이 하나일 때만 누구의 것인지 안다.
async function noteLost(db, role, digest) {
  const now = stamp(), owners = await all(db, `SELECT owner FROM ieum_link WHERE role=?
    UNION SELECT owner FROM ieum_rest_poll WHERE role=? UNION SELECT owner FROM ieum_role_key WHERE role=? LIMIT 2`, role, role, role);
  if (owners.length !== 1) return;
  const { owner } = owners[0], one = "owner=? AND role=? AND retired_by='lost'";
  const again = 'seen>issued_at AND seen>' + (now - 3 * 86400);
  await db.batch([
    q(db, `INSERT OR IGNORE INTO ieum_role_key(digest,owner,role,kind,issued_at,seen,retired_at,retired_by)
      SELECT ?,?,?,'rest',?,?,?,'lost' WHERE NOT EXISTS(SELECT 1 FROM ieum_role_key WHERE ${one} AND issued_at>?)
        AND (SELECT count(*) FROM ieum_role_key WHERE ${one} AND ${again})<3`, digest, owner, role, now, now, now, owner, role, now - 60, owner, role),
    q(db, `DELETE FROM ieum_role_key WHERE digest IN (SELECT digest FROM ieum_role_key WHERE ${one}
      ORDER BY (${again}) DESC, seen DESC LIMIT -1 OFFSET 3)`, owner, role),
  ]);
}
// 받아들이지 않은 키의 401. 무엇이 문제인지와 다음에 할 일을 말한다. 키 값은 되돌려 주지 않는다.
async function keyRefused(db, req, kind, role = null) {
  const auth = req.headers.get('authorization'), custom = req.headers.get('x-ieum-key');
  // 키를 /mcp에 넣은 사람은 키만 바꾸면 또 막힌다. 주소도 함께 고치게 한다.
  const place = new URL(req.url).pathname === '/mcp' ? ' 앱에 넣은 주소의 끝은 /mcp에서 /bridge로 바꾸세요.' : '';
  const step = (whose, by) => keyNextStep(kind, whose, by, new URL(req.url).origin);
  const answer = (code, error, next = step(role)) => json({ error, code, next: next + place }, 401, {
    'WWW-Authenticate': kind === 'rest' ? 'Bearer realm="ieum-rest"' : 'Bearer realm="ieum"' + (auth === null ? '' : ', error="invalid_token"'),
  });
  if (auth === null && custom === null)
    return answer('key_missing', '키가 없습니다. 머리글 Authorization: Bearer [키] 또는 X-Ieum-Key: [키] 가운데 하나로 보내세요.');
  if (auth !== null && custom !== null)
    return answer('key_twice', '키를 두 곳에 보냈습니다. Authorization과 X-Ieum-Key 가운데 하나만 쓰세요.');
  const token = auth === null ? custom : /^Bearer (.+)$/i.exec(auth)?.[1] ?? '';
  const mine = /^irp_[a-f0-9]{40}$/.test(token) ? 'rest' : /^ieum_[a-f0-9]{80}$/i.test(token) ? 'mcp' : null;
  if (kind === 'mcp' && /^i(?:g)?a_/i.test(token))
    return answer('app_expired', '앱 연결이 끝났습니다.', '앱에서 이음을 다시 연결하고 협업실에서 승인하세요.');
  if (!mine) return answer('key_format', kind === 'rest'
    ? '조회 키의 모양이 아닙니다. irp_로 시작하는 44자인지, 안내 글자가 그대로 들어가지 않았는지 확인하세요.'
    : '연결 키의 모양이 아닙니다. ieum_로 시작하는 85자인지, 안내 글자가 그대로 들어가지 않았는지 확인하세요.');
  if (mine !== kind) return answer('key_kind', kind === 'rest'
    ? '연결 키를 보냈습니다. 이 주소는 조회 키(irp_…)로만 열립니다.'
    : '조회 키를 보냈습니다. 여기에는 연결 키(ieum_…)가 필요합니다.');
  const digest = await hash(token);
  const unknown = () => answer('key_unknown', kind === 'rest'
    ? '이음에 없는 키입니다. 비서나 PC를 다시 연결하면서 바뀐 옛 키이거나, 앞뒤가 잘렸거나, 다른 협업실의 키입니다.'
    : '이음에 없는 키입니다. 앞뒤가 잘리지 않았는지, 다른 협업실의 키가 아닌지 확인하세요.');
  const old = await first(db, 'SELECT owner,role,kind,retired_at,retired_by,seen FROM ieum_role_key WHERE digest=? AND retired_at IS NOT NULL', digest);
  if (old) {
    // 옛 키로 계속 부르는 곳이 있으면 협업실이 알 수 있게 남긴다(1분에 한 번).
    // PC 연결 도구가 낸 것은 남기지 않는다. 스스로 멈추고 PC 상자에서 알리므로, 앱의 키를 바꾸라는 말은 틀린 안내가 된다.
    if ((!old.seen || old.seen < stamp() - 60) && !(old.kind === 'rest' && runnerOf(req) === 'pc')) await run(db, 'UPDATE ieum_role_key SET seen=? WHERE digest=? AND retired_at IS NOT NULL', stamp(), digest);
    if (old.retired_by === 'lost') return unknown();
    const [code, why] = keyWhy[old.retired_by] || keyWhy.off;
    return answer(code, `멈춘 키입니다. ${keyTime(old.retired_at)}에 ${why}`, step(old.role, old.retired_by));
  }
  const live = kind === 'rest'
    ? await first(db, `SELECT role,used FROM ${restKeys} WHERE digest=?`, digest)
    : await first(db, `SELECT role,used FROM ${mcpKeys} WHERE mcp_hash=?`, digest);
  if (live && live.used <= stamp() - linkIdle)
    return answer('key_idle', '60일 동안 쓰지 않아 멈춘 키입니다.', step(live.role));
  if (live && role && live.role !== role)
    return answer('key_role', `${roleNames[live.role]}의 키입니다. ${roleNames[role]} 주소에서는 쓸 수 없습니다.`, `/api/v1/${live.role}/check 를 부르거나 ${roleNames[role]}의 키를 넣으세요.`);
  if (live && place)
    return answer('key_address', '키는 맞지만 주소가 다릅니다. /mcp는 앱에서 승인받아 쓰는 주소이고, 연결 키는 /bridge에서 씁니다.', '키는 그대로 두세요.');
  // PC 연결 도구는 이 대답을 받으면 스스로 멈추고 PC 상자에서 알린다. 앱의 키를 바꾸라는 말은 틀린 안내다.
  if (kind === 'rest' && role && !live && runnerOf(req) !== 'pc') await noteLost(db, role, digest);
  return unknown();
}
// 최근 사흘 안에 멈춘 키로 부른 곳. 그 뒤 새 앱 키를 만들었으면 알리지 않는다.
// 새 키를 만들고 하루 안에 온 옛 키는, 그친 지 10분이 지나 새 키로 들어왔으면(쉬는 중의 조회 grace 포함) 알리지 않는다. 하루가 지나도 오면 옛 키를 쓰는 예약이 따로 있는 것이다.
// 예) 새 키를 만들고 붙여 넣기 전에 옛 키가 한 번 더 옴 → 새 키로 잘 들어오면 저절로 사라진다.
// 피클이 키 없이(전용 브라우저) 들어온 뒤에도 알리지 않는다. 그보다 뒤에 옛 키가 다시 오면 다시 알린다.
// 이음에 없는 키는 같은 키가 두 번째 왔을 때부터 알린다. 모르는 사람의 한 번에 멀쩡한 키를 바꾸게 하지 않는다.
const staleKeys = async (db, owner) => (await all(db, `SELECT s.role,s.kind,s.retired_at,s.retired_by,s.seen FROM ieum_role_key s
  WHERE s.owner=? AND s.retired_at IS NOT NULL AND s.seen>? AND s.seen>=max(
    coalesce((SELECT max(a.issued_at,CASE WHEN s.seen<a.issued_at+86400 THEN max(coalesce(a.last_poll,0),coalesce(a.last_test,0),coalesce(a.grace,0))-600 ELSE 0 END) FROM ieum_role_key a WHERE a.owner=s.owner AND a.role=s.role AND a.kind='rest' AND s.kind='rest' AND a.retired_at IS NULL),0),
    coalesce((SELECT max(coalesce(n.last_test,0),coalesce(n.last_poll,0)) FROM ieum_rest_native n WHERE n.owner=s.owner AND n.role=s.role AND s.role='pickle' AND s.kind='rest'),0),
    coalesce((SELECT l.mcp_issued FROM ieum_link l WHERE l.owner=s.owner AND l.role=s.role AND s.kind='mcp'),0))
    AND (s.retired_by<>'lost' OR s.seen>s.issued_at)
  ORDER BY s.seen DESC`, owner, stamp() - 3 * 86400))
  // 이음에 없는 키는 여러 개여도 비서마다 한 줄로 알린다.
  .filter((s, i, list) => s.retired_by !== 'lost' || i === list.findIndex((x) => x.role === s.role && x.retired_by === 'lost'));
// 90일 지난 멈춘 키 기록 정리. 앞 버전(1.33.0까지)으로 되돌렸던 협업실에서는, 이 표를 모르는 앞 버전이 남겨 둔 키도 지운다.
// ① 이 버전의 ‘모두 끊기’는 이 표를 스스로 비운다. 끊은 때보다 먼저 만든 키가 남아 있으면 앞 버전에서 끊은 것이다.
// ② 이 버전의 ‘해제’는 이 표의 연결 키를 멈춘다. 해제한 때보다 먼저 만든 연결 키가 살아 있으면 앞 버전에서 해제한 것이다.
// ③ 앞 버전에서 PC를 다시 연결했으면(개정 번호에 표시가 없다) 그보다 먼저 받은 PC 연결 키는 버린 것이다.
const keySweep = (db, now) => run(db, `DELETE FROM ieum_role_key WHERE retired_at<?
  OR EXISTS(SELECT 1 FROM ieum_security_log s WHERE s.owner=ieum_role_key.owner AND s.event='lockdown' AND s.at>ieum_role_key.issued_at)
  OR kind='mcp' AND retired_at IS NULL AND EXISTS(SELECT 1 FROM ieum_security_log s WHERE s.owner=ieum_role_key.owner AND s.event='connection_off' AND s.at>ieum_role_key.issued_at
    AND json_extract(s.detail,'$.kind')='mcp' AND json_extract(s.detail,'$.role')=ieum_role_key.role)
  OR kind='mcp' AND EXISTS(SELECT 1 FROM ieum_rest_poll p JOIN ieum_link l ON l.owner=p.owner AND l.role=p.role AND l.mcp_issued=p.issued_at
    WHERE p.owner=ieum_role_key.owner AND p.role=ieum_role_key.role AND p.issued_at>ieum_role_key.issued_at AND p.revision NOT LIKE '00000000%')`, now - 90 * 86400);
