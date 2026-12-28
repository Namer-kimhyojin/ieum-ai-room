// 옵시디언으로 보내기·전체 받기: 화면(state)에 없는 것만 준다. 글로 엮는 일은 화면이 한다(shared/vault-note.js).
// 소유자만 부른다. 관리자만 보는 파일은 이름도 주지 않는다. 바꾸는 것은 내가 고른 분야뿐이다.
// 예) { ids: [8] } → { items: [{ id: 8, doc: { from: 'written', role: 'muse', file_id: 31, text: '# 강연 정리…' }, files: [{ file_id: 31, name: '결과보고_8.docx' }] }] }
const vaultMax = 10;
// from: written 비서가 쓴 원문 · file 파일에서 뽑은 글(지난 업무, 직접 올린 파일) · none 글을 뽑을 수 없음
async function vaultDoc(env, owner, d) {
  const row = await first(env.DB, 'SELECT object_key,has_text FROM ieum_file WHERE owner=? AND file_id=?', owner, d.file_id);
  if (!row) return null;
  const kept = row.has_text && row.object_key ? await libraryExtracted(libraryStorage(env), row).catch(() => null) : null;
  const text = kept?.source || kept?.text;
  return { from: kept?.source ? 'written' : text ? 'file' : 'none', role: d.role, file_id: d.file_id, ...(text ? { text } : {}) };
}
const vaultPosts = (db, owner, ids) => contentSafe(() => all(db, `SELECT c.job_id,p.texts,p.channels,
    (SELECT json_group_array(t.channel) FROM ieum_post_target t WHERE t.post_id=p.id AND t.status='done') AS done
  FROM ieum_post p JOIN ieum_content c ON c.id=p.content_id AND c.owner=p.owner
  WHERE p.owner=? AND p.status<>'cancelled' AND c.cancelled_at IS NULL AND c.job_id IN (SELECT value FROM json_each(?))`, owner, ids), []);
// 내가 고른 분야 { 업무 번호: 분야 }. 표(0054)를 아직 만들지 않은 협업실에서도 화면은 그대로 열린다.
const noteFields = async (db, owner) => Object.fromEntries((await contentSafe(() => all(db, 'SELECT job_id,field FROM ieum_note_field WHERE owner=?', owner), [])).map((r) => [r.job_id, r.field]));
// 분야 고르기: { field: { id: 5, name: '지역·정책' } }. 이름을 비우면 피클이 적은 분야로 돌아간다. 이름은 옵시디언의 글 이름이 되므로 못 쓰는 글자를 막는다.
async function noteFieldSet(db, owner, field) {
  const name = typeof field?.name === 'string' ? field.name.normalize('NFC').trim() : null;
  ensure(Number.isSafeInteger(field?.id) && field.id > 0 && name !== null && Object.keys(field).length === 2, 400, '업무 번호(id)와 분야 이름(name)을 보내세요.');
  ensure([...name].length <= 20 && !/[\\/:*?"'`<>|#^[\]%.\p{C}]/u.test(name), 400, '분야 이름은 20자까지이고, 마침표나 / # [ ] 같은 기호는 쓸 수 없습니다.');
  ensure(await first(db, 'SELECT id FROM ieum_job WHERE owner=? AND id=? AND test_until IS NULL', owner, field.id), 404, '업무를 찾을 수 없습니다.');
  if (name) await run(db, 'INSERT INTO ieum_note_field(owner,job_id,field,at) VALUES(?,?,?,?) ON CONFLICT(owner,job_id) DO UPDATE SET field=excluded.field,at=excluded.at', owner, field.id, name, stamp());
  else await run(db, 'DELETE FROM ieum_note_field WHERE owner=? AND job_id=?', owner, field.id);
  return { note_fields: await noteFields(db, owner) };
}
async function vaultAction(env, owner, data) {
  if (data.field !== undefined && Object.keys(data).length === 1) return noteFieldSet(env.DB, owner, data.field);
  const { ids } = data;
  ensure(Object.keys(data).length === 1 && Array.isArray(ids) && ids.length > 0 && ids.length <= vaultMax && new Set(ids).size === ids.length &&
    ids.every((id) => Number.isSafeInteger(id) && id > 0), 400, '업무 번호(ids)를 1~' + vaultMax + '개 보내세요.');
  const db = env.DB, list = JSON.stringify(ids), pick = '(SELECT value FROM json_each(?))';
  const [jobs, files, posts] = await Promise.all([
    all(db, `SELECT j.*, ${deliverableStateSql('j')} FROM ieum_job j WHERE j.owner=? AND j.test_until IS NULL AND j.id IN ${pick} ORDER BY j.id`, owner, list),
    all(db, `SELECT job_id,file_id,name FROM ieum_file f WHERE owner=? AND job_id IN ${pick} AND roles<>'[]'
      AND NOT EXISTS (SELECT 1 FROM ieum_file n WHERE n.owner=f.owner AND n.previous_id=f.file_id) ORDER BY file_id`, owner, list),
    vaultPosts(db, owner, list),
  ]);
  return { items: await Promise.all(jobs.map(async (job) => {
    const d = reportItem(job), mine = files.filter((f) => f.job_id === job.id).map(({ file_id, name }) => ({ file_id, name }));
    // 피클이 정리한 문서는 최종 보고와 같은 글이다.
    const doc = d?.file_id && d.role !== 'pickle' ? await vaultDoc(env, owner, d) : null;
    const texts = posts.filter((p) => p.job_id === job.id).flatMap((p) => {
      const said = JSON.parse(p.texts), done = JSON.parse(p.done);
      return JSON.parse(p.channels).map((c) => ({ name: socialKinds[c]?.name || c, text: contentTextOf(said, c), done: done.includes(c) })).filter((x) => x.text);
    });
    return { id: job.id, ...(doc ? { doc } : {}), files: mine, ...(texts.length ? { posts: texts } : {}) };
  })) };
}
