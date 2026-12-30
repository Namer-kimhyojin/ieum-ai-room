// 지식 노트 화면(일감 → 지식 노트): 주제 한 줄로 맡기고, 진행 중인 글과 완료한 글을 한곳에서 본다(상태 말은 docs/glossary.md).
// 다 쓴 지식 노트는 서버가 지식 창고에 저절로 넣고(worker/knowledge.js knowledgeSync), 연결해 둔 옵시디언 폴더에도 들어간다(ui/vault.js vaultDiskDo).
// 예전 문서 제작(신청서·안내문 파일 만들기)은 이 화면의 ‘문서 파일 만들기’로 들어간다(#compose).
// 비서마다 맡은 영역과 다 썼는지.
// 예) notesParts({ roles: ['duet', 'dots'], results: { duet: '# 국비 지원\n…' }, brief: { assignments: [{ role: 'dots', task: '지방비 지원', by: 'owner' }] } })
//   → [{ role: 'duet', area: '국비 지원', done: true }, { role: 'dots', area: '지방비 지원', done: false }]
function notesParts(j) {
  const roles = [...new Set([...(Array.isArray(j?.roles) ? j.roles : []), ...Object.keys(j?.results || {})])];
  return roles.map((k) => {
    const text = j.results?.[k], given = (j.brief?.assignments || []).find((a) => a.role === k);
    // 영역 이름: 낸 글의 첫 큰 제목, 아직이면 나눠 받은 일의 첫 줄(이음이 채운 기본 문구는 빼고)
    const area = (text && knowledgeSplit(text).title) || (given && given.by !== 'default' ? String(given.task ?? '').split('\n')[0].trim() : '');
    return { role: k, done: Boolean(text), area: [...area].slice(0, 60).join('') };
  });
}
const notes = (() => {
  let pending = null;
  const here = () => mode === 'notes';
  const op = (label, value, id, cls = 'light') => `<button type="button" class="${cls}" data-action="notes-op" data-value="${value}" data-id="${id}">${label}</button>`;
  const lead = () => officeJosa(mainName(), '이', '가');
  // 메인이 아직 영역을 나누지 않은 요청
  const waiting = () => (state.plans || []).filter((p) => p.status === 'pending' && String(p.directive ?? '').startsWith(knowledgeMark));
  const mine = () => state.jobs.filter(knowledgeJob).sort((a, b) => b.created_at - a.created_at || b.id - a.id);
  const kind = '<span class="of-kind">지식 노트</span>';
  const planRow = (p) => `<li class="rs-row nt-row"><div class="rs-main"><p class="rs-meta">${kind}<small>${time(p.created_at)}</small></p><h3>${h(knowledgeTopic(p))}</h3>` +
    `<p class="nt-now">${lead()} 영역을 나누는 중입니다. 다음 확인 때 비서마다 맡깁니다</p></div></li>`;
  const part = (p) => `<li${p.done ? ' class="is-done"' : ''}>${avatar(p.role)}<span><b>${names[p.role]}</b>${p.area ? ' ' + h(p.area) : ''}</span><small>${p.done ? '다 씀' : '쓰는 중'}</small></li>`;
  const writing = (j) => {
    const parts = notesParts(j), wrote = parts.filter((p) => p.done).length;
    return `<li class="rs-row nt-row"><div class="rs-main"><p class="rs-meta">${kind}<small>#${j.id} · ${time(j.created_at)} · 비서 ${parts.length}명 가운데 ${wrote}명이 썼습니다</small></p>` +
      `<h3>${h(knowledgeTopic(j))}</h3><ul class="nt-parts">${parts.map(part).join('')}</ul>` +
      (parts.length && wrote === parts.length ? `<p class="nt-now">${lead()} 글을 확인하고 정리하면 ‘완료’로 옮겨 갑니다</p>` : '') +
      `</div><div class="rs-acts">${op('업무함에서 열기', 'open', j.id, 'flat')}</div></li>`;
  };
  const done = (j) => {
    const who = notesParts(j).filter((p) => p.done), known = results.isLoaded(), has = known && results.kept(j.id);
    return `<li class="rs-row nt-row"><div class="rs-main"><p class="rs-meta">${kind}${has ? '<span class="state is-ok">지식 창고에 있음</span>' : known ? '<span class="state">지식 창고에 없음</span>' : ''}` +
      `<small>#${j.id} · ${time(j.created_at)} · 글 ${who.length}개${who.length ? ' (' + who.map((p) => names[p.role]).join('·') + ')' : ''}</small></p>` +
      `<h3>${h(knowledgeTopic(j))}</h3></div><div class="rs-acts">${op('보기', 'view', j.id)}${vaultKnow(j)}</div></li>`;
  };
  const list = (label, rows, none) => `<section class="nt-list" aria-label="${label}"><h2>${label} <small>${rows.length}</small></h2>` +
    (rows.length ? `<ul class="rs-list">${rows.join('')}</ul>` : `<p class="of-none">${none}</p>`) + `</section>`;
  function page() {
    const all = mine();
    return `<div class="nt-page" id="notes">` +
      pageHead('지식 노트', '주제 한 줄이면 비서들이 영역을 나눠 조사하고, 옵시디언 글(md)로 남깁니다', '<a class="nt-file" href="#compose">문서 파일 만들기</a>') +
      `<div class="nt-two"><div class="nt-write">${knowledgeCard()}${results.link()}</div><div class="nt-lists">` +
      list('진행 중', [...waiting().map(planRow), ...all.filter((j) => !j.final).map(writing)], '쓰고 있는 지식 노트가 없습니다') +
      list('완료', all.filter((j) => j.final).map(done), '다 쓴 지식 노트가 여기에 모입니다') + `</div></div></div>`;
  }
  // 지식 창고에 무엇이 들어 있는지 읽은 뒤 한 번 더 그린다(읽을 때 서버가 다 쓴 지식 노트를 넣는다)
  const enter = () => (pending = results.load().catch(() => false).then(() => { if (here() && !modal.open) render(); }));
  const ready = () => pending || enter();
  async function click(btn) {
    const { value, id } = btn.dataset, num = Number(id);
    if (value === 'open') {
      pick = num;
      mobileDetail = true;
      history.replaceState(null, '', location.pathname + '#jobs');
      return switchBoard('jobs');
    }
    if (value === 'view') {
      // 결과물 화면에서 비서들의 대화와 옵시디언 글을 본다
      history.replaceState(null, '', location.pathname + '#results');
      results.show(results.kept(num) ? 'store' : 'shelf');
      switchBoard('office');
      return results.click({ dataset: { value: 'view', id: String(num) } });
    }
  }
  return { page, enter, ready, click };
})();
