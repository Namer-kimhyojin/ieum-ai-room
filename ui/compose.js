const composer = (() => {
  // The draft and download buffers stay in memory. Only explicit actions send project data.
  const labelsByKey = {
    title: '행사명',
    date: '날짜',
    time: '시작 시각',
    place: '장소',
    capacity: '정원',
    budget: '예산 한도',
    registration: '신청 방법',
    purpose: '목적',
    audience: '대상',
    schedule: '운영 순서',
    preparation: '준비 사항',
    manager: '담당',
    notice: '안내 문안',
    request: '추가 요청과 제외 조건',
    items: '예산 내역',
    formats: '제작 형식',
    confirmed: '확정 여부',
    sources: '출처',
  };
  const facts = ['title', 'date', 'time', 'place', 'capacity', 'budget', 'registration'];
  const formatNames = {
    docx: '운영계획서',
    xlsx: '세부 예산표',
    pdf: '참가 안내문',
    hwpx: '결재용 계획서',
    pptx: '보고용 발표자료',
    png: '안내 포스터',
    zip: '원본과 파일 명세',
  };
  const fileKinds = { docx: '워드', xlsx: '엑셀', pdf: 'PDF', hwpx: '한글', pptx: '파워포인트', png: '그림 (PNG)', zip: '압축 파일' };
  const basicFormats = ['docx', 'xlsx', 'pdf'];
  const formats = [...basicFormats, 'hwpx', 'pptx', 'png'];
  function available(k) {
    if (!formats.includes(k) || !Object.hasOwn(composeTypes, k)) return false;
    if (basicFormats.includes(k)) return true;
    if ((u?.p?.extensions ?? state?.extensions) === false) return false;
    return {
      hwpx: typeof makeHangul === 'function',
      pptx: typeof makePresentation === 'function',
      png: typeof makePoster === 'function',
    }[k];
  }
  function unsupported(d) {
    const unavailable = d.formats.filter((k) => !available(k));
    if (!unavailable.length) return '';
    return (
      unavailable.map((k) => formatNames[k] + '(' + k.toUpperCase() + ')').join(' · ') +
      ' 형식은 지금 만들 수 없습니다. 다른 형식으로 자동 대체하지 않습니다. 만들 문서를 직접 바꾸세요.'
    );
  }
  // Match the server's two independent switches. Withdrawals, rejections and
  // existing downloads remain available when only new formats are paused.
  const serverChanges = new Set([
    'save', 'render', 'render-accepted', 'approve', 'finalize', 'revoke', 'reject',
    'assign', 'direct', 'accept', 'return', 'disable', 'capability', 'copy-file',
    'submit', 'issue', 'next',
  ]);
  const requiresFormats = new Set(['render', 'render-accepted', 'approve', 'finalize', 'assign', 'accept']);
  function writeBlock(op) {
    if (!serverChanges.has(op)) return '';
    if ((u?.p?.compose_writable ?? state?.compose_writable) === false)
      return '지금 문서 제작은 읽기 전용입니다. 저장된 파일을 내려받거나 이 기기에서 초안을 미리 볼 수 있습니다.';
    if (requiresFormats.has(op) && u?.p && unsupported(u.p.input))
      return '추가 형식 제작이 일시 중지되어 맡기기·채택·제작·승인·확정을 할 수 없습니다. 이미 만든 파일은 계속 내려받을 수 있습니다.';
    return '';
  }
  // typing: 적는 화면에서만 포스터 글자 수를 미리 알린다.
  function verificationNote(kinds, typing = false) {
    return (
      (kinds.some((k) => ['hwpx', 'pptx'].includes(k))
        ? '<p class="cp-compat">한컴오피스 한글과 Microsoft PowerPoint에서 열었을 때의 모양은 아직 확인하지 못했습니다. 쓰기 전에 문단과 표를 직접 확인하세요.</p>'
        : '') +
      (typing && kinds.includes('png')
        ? '<p class="cp-compat">안내 포스터에는 행사명 40자, 장소 48자, 신청 방법 72자, 안내 문안 180자까지 들어갑니다.</p>'
        : '')
    );
  }
  const statusName = {
    draft: '초안',
    review: '승인 전 검토',
    approved: '승인 완료',
    final: '확정 완료',
    ready: '확인 대기',
    waiting: '앞일 기다림',
    done: '채택 완료',
    submitted: '검토 대기',
    retry: '재시도 대기',
    hold: '보류',
  };
  const screens = {
    edit: '자료 입력',
    assign: '담당 협업',
    proof: '문안과 파일 승인',
    finish: '검수·확정',
    history: '버전 기록',
  };
  const amount = (n) => (Number.isFinite(n) ? n.toLocaleString('ko-KR') : '—');
  const money = (n) => amount(n) + '원';
  const dateLabel = (s) => {
    const date = new Date(s);
    return s && Number.isFinite(+date)
      ? date.toLocaleString('ko-KR', {
          timeZone: 'Asia/Seoul',
          year: 'numeric',
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      : '';
  };
  const row = () => ({ name: '', quantity: 1, price: 0, unit: '' });
  const blank = () => ({
    title: '',
    date: '',
    time: '',
    place: '',
    capacity: null,
    budget: null,
    registration: '',
    purpose: '',
    audience: '',
    schedule: '',
    preparation: '',
    manager: '',
    notice: '',
    request: '',
    items: [row()],
    formats: [...basicFormats],
    requestedRoles: [],
    excludedRoles: [],
    confirmed: Object.fromEntries(facts.map((k) => [k, false])),
    sources: Object.fromEntries(facts.map((k) => [k, '직접 입력'])),
  });
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const button = (text, op, key = '', cls = 'light', sym = '', disabled = false) =>
    action(
      h(text),
      'compose-op',
      sym,
      cls,
      `data-value="${op}" data-id="${h(key)}"${disabled || writeBlock(op) ? ' disabled' : ''}`,
    );
  const tag = (s, tone = '') => `<span class="state${tone && ' is-' + tone}">${h(s)}</span>`;
  const message = (html, tone = '') => `<div class="band cp-msg${tone && ' is-' + tone}">${html}</div>`;
  const note = (text, tone = '') => message(h(text), tone);
  const field = (key, label, attributes, value = '', type = 'text') =>
    `<label class="cp-field">${h(label)}<input type="${type}" autocomplete="off" spellcheck="false" data-cp="${h(key)}" value="${h(value)}" ${attributes}></label>`;
  const area = (key, label, value, limit, rows = 3, placeholder = '') =>
    `<label class="cp-field">${h(label)}<textarea autocomplete="off" spellcheck="false" rows="${rows}" maxlength="${limit}" data-cp="${h(key)}" placeholder="${h(placeholder)}">${h(value)}</textarea></label>`;
  // what: 화면에는 안 보이고 읽어 주는 프로그램만 읽는 앞말. 예: ‘행사명 확정’
  const check = (key, label, yes = false, disabled = false, what = '') =>
    `<label class="cp-check"><input type="checkbox" data-cp="${h(key)}"${yes ? ' checked' : ''}${disabled ? ' disabled' : ''}>${what && `<span class="cp-sr">${h(what)} </span>`}${h(label)}</label>`;
  const choices = (key, label, values, current) => `<label class="cp-field">${h(label)}
    <select data-cp="${h(key)}">${Object.entries(values)
      .map(([k, v]) => `<option value="${h(k)}"${k === current ? ' selected' : ''}>${h(v)}</option>`)
      .join('')}</select></label>`;
  const group = (heading, content, help = '', actions = '', cls = '') => `<section class="cp-sec${cls && ' ' + cls}">
    <div class="cp-head"><h2>${h(heading)}</h2>${actions}</div>
    ${help ? `<p class="cp-intro">${h(help)}</p>` : ''}${content}</section>`;
  const panel = (heading, content, help = '') => group(heading, content, help, '', 'pane');
  // 접는 곳. 화면을 다시 그려도(항목 추가, 확정 등) 펼친 곳은 펼친 채로 둔다.
  let folds = new Map();
  function rememberFolds() {
    folds = new Map(
      [...(document.querySelectorAll('#composer details[data-fold]') || [])].map((el) => [el.dataset.fold, el.open]),
    );
  }
  const fold = (key, heading, content, open = false) =>
    `<details class="fold" data-fold="${h(key)}"${(folds.get(key) ?? open) ? ' open' : ''}><summary>${heading}</summary><div class="cp-fold">${content}</div></details>`;
  const more = (heading, content) =>
    `<details class="fold"><summary>${heading}</summary><div class="cp-fold">${content}</div></details>`;
  // 파일마다 어떤 모양이 나오는지 알려 주는 작은 그림. 실제 파일의 짜임(표, 결재란, 표지)을 줄여 그렸다.
  const line = (x, y, w, c = 'l', t = 3) => `<rect class="${c}" x="${x}" y="${y}" width="${w}" height="${t}" rx="${t / 2}"/>`;
  const box = (x, y, w, t, c = 't', r = 1.5) => `<rect class="${c}" x="${x}" y="${y}" width="${w}" height="${t}" rx="${r}"/>`;
  const rules = (d) => `<path class="r" d="${d}"/>`;
  const pages = {
    docx: line(24, 12, 16) + line(24, 18, 34, 'a', 5) + box(24, 29, 11, 21) + rules('M24 29h40v21H24ZM24 36h40M24 43h40M35 29v21') +
      line(24, 57, 14, 'a') + line(24, 64, 40) + line(24, 70, 34),
    xlsx: line(24, 12, 28, 'a', 5) + box(24, 23, 40, 8, 'a') + box(24, 63, 40, 8) +
      rules('M24 23h40v48H24ZM24 31h40M24 39h40M24 47h40M24 55h40M24 63h40M40 31v40M52 31v40'),
    pdf: line(27, 14, 34, 'a', 5) + line(33, 22, 22, 'a', 5) + box(24, 34, 40, 22) + line(28, 39, 8, 'a') + line(40, 39, 20) +
      line(28, 45, 8, 'a') + line(40, 45, 16) + line(28, 51, 8, 'a') + line(40, 51, 18) + line(24, 63, 40) + line(24, 69, 30),
    hwpx: line(26, 11, 36, 'a', 5) + box(34, 21, 30, 5) + rules('M34 21h30v13H34ZM34 26h30M44 21v13M54 21v13') + line(24, 42, 16, 'a') +
      line(24, 49, 40) + line(24, 55, 34) + rules('M24 62h40v10H24ZM24 67h40M37 62v10'),
    pptx: box(20, 14, 60, 42, 'p') + box(8, 22, 60, 42, 'p') + box(8, 22, 36, 42, 'a') + line(13, 33, 24, 'w', 4) + line(13, 41, 18, 'w', 4) +
      line(13, 54, 14, 'w', 2) + line(49, 34, 13) + line(49, 41, 9, 'a', 5) + line(49, 52, 14),
    png: box(16, 4, 56, 42, 'a', 3) + line(23, 16, 38, 'w', 6) + line(23, 26, 28, 'w', 6) + line(23, 54, 26, 'a', 5) + line(23, 63, 34) +
      line(23, 69, 38) + line(23, 75, 24),
    zip: box(24, 8, 48, 62, 'p', 3) + box(16, 16, 48, 64, 'p', 3) + line(24, 28, 26, 'a', 5) + line(24, 39, 32) + line(24, 46, 28) + line(24, 53, 32),
  };
  const sketch = (k) =>
    `<svg class="cp-pic" aria-hidden="true" viewBox="0 0 88 88">${['pptx', 'zip'].includes(k) ? '' : box(16, 4, 56, 80, 'p', 3)}${pages[k] || ''}</svg>`;
  const bullets = (list) =>
    list?.length ? `<ul class="cp-bullets">${list.map((s) => `<li>${h(s)}</li>`).join('')}</ul>` : '';
  const selected = (list, key, on) => (on ? [...new Set([...list, key])] : list.filter((k) => k !== key));
  const statuses = (status) =>
    tag(
      statusName[status] || status,
      { done: 'ok', final: 'ok', approved: 'ok', hold: 'bad', retry: 'wait', submitted: 'wait', review: 'now', ready: 'now' }[status] || '',
    );
  let u, suspended;
  function hasDraft(s) {
    return !!(s && (s.dirty || s.response || s.report || s.reason ||
      Object.values(s.answers || {}).some((v) => v.share || v.reason)));
  }
  function suspend() {
    if (!hasDraft(u) || !isOwner()) return false;
    // Detach the editor from pending responses. Keep its request ID for an
    // explicit same-operation retry, but never keep a pending confirmation.
    suspended = { ...u, busy: false, pending: null, selectJob: false,
      previews: [], inspected: [], diagnostic: null };
    if (suspended.page === 'list') suspended.page = suspended.from || 'edit';
    reset();
    return true;
  }
  function resume() {
    u = suspended;
    suspended = null;
    if (u.p) {
      u.p.extensions = state.extensions;
      u.p.compose_writable = state.compose_writable;
    }
  }
  function reset() {
    u?.diagnostic?.controller?.abort();
    releasePoster();
    u = null;
  }
  function start() {
    reset();
    u = {
      role,
      workspace: state?.compose_workspace,
      page: isOwner() ? 'edit' : 'tasks',
      d: blank(),
      dirty: false,
      p: null,
      inspected: [],
      previews: [],
      pending: null,
      collaboration: [],
      answers: {},
      qualifications: {},
    };
  }
  function hasLocalDraft() {
    return hasDraft(u);
  }
  const debateTargets = ['purpose', 'audience', 'schedule', 'preparation', 'manager', 'notice', 'request'];
  const debateSource = (d) => /(?:^| · )토론 #\d+/.test(d.sources?.title || '');
  function checkDebate(id) {
    if (!isOwner() || DEMO || agentView || mode !== 'debate' || !Number.isSafeInteger(id) || id <= 0)
      throw Error('관리자가 토론방에서 문서 초안을 만들 수 있습니다.');
    if (u?.busy || suspended) throw Error('진행 중인 문서 작업을 먼저 마쳐 주세요.');
    if (!state?.compose_workspace || (u && (u.role !== role || u.workspace !== state.compose_workspace)))
      throw Error('문서를 작성한 계정으로 돌아가세요.');
  }
  // Keep references to the current editor private. The picker receives only
  // the destination fields and a guard against a changed draft or account.
  function debateDraft(id) {
    checkDebate(id);
    const session = u, workspace = state.compose_workspace;
    const locked = u?.p?.status === 'final';
    const editing = !locked && !!(u?.p || hasLocalDraft());
    const draft = editing ? u.d : blank();
    const before = JSON.stringify(u?.d);
    const fields = Object.fromEntries(debateTargets.map((k) => [k, draft[k] ?? '']));
    const targets = Object.fromEntries(debateTargets.map((k) => [k, labelsByKey[k]]));
    const source = editing ? draft.sources.title : '';
    function guard() {
      checkDebate(id);
      if (state.compose_workspace !== workspace || u !== session || before !== JSON.stringify(u?.d))
        throw Error('작성 중인 문서가 바뀌었습니다. 창을 닫고 다시 선택하세요.');
    }
    function preview(pieces) {
      const result = { ...fields };
      const refs = new Set();
      for (const { target, text, ref } of pieces) {
        if (!debateTargets.includes(target) || !text?.trim() || !ref)
          throw Error('발췌할 내용과 넣을 항목을 선택하세요.');
        const value = result[target] + (result[target] ? '\n' : '') + text;
        if (value.length > composeLimits[target])
          throw Error(targets[target] + '에서 ' + (value.length - composeLimits[target]) + '자를 줄여 주세요. 기존 내용은 유지됩니다.');
        result[target] = value;
        refs.add(ref);
      }
      const trace = [source, '토론 #' + id + ' ' + [...refs].join('·')].filter(Boolean).join(' · ');
      if (trace.length > 160)
        throw Error('행사명 출처가 160자를 넘습니다. 선택한 항목을 줄이거나 문서 제작에서 기존 출처를 정리하세요.');
      return { result, trace };
    }
    function append(pieces, title) {
      guard();
      if (!pieces.length) throw Error('먼저 발췌한 부분을 추가하세요.');
      const { result, trace } = preview(pieces);
      if (!editing) {
        if (hasLocalDraft()) throw Error('먼저 문서 제작에서 작성 중인 내용을 확인하세요.');
        if (!title?.trim() || title.length > composeLimits.title) throw Error('행사명을 1~90자로 입력하세요.');
        start();
        u.d.title = title;
      }
      Object.assign(u.d, result);
      u.d.sources.title = trace;
      u.d.confirmed.title = false;
      u.pending = null;
      u.page = 'edit';
      markEdit();
    }
    return { editing, locked, fields, targets, title: draft.title, project: editing && u.p?.id, guard, preview, append };
  }
  // Only the reviewed fields enter a new local draft. Do not carry across
  // confirmations, assignments, attachments or an existing project's ID.
  function fromDebate(id, fields, discard) {
    checkDebate(id);
    if (hasLocalDraft() && discard !== true) throw Error('저장하지 않은 문서를 버릴지 먼저 확인하세요.');
    const draft = blank();
    for (const key of ['title', 'purpose', 'preparation', 'request']) {
      const value = fields[key];
      if (typeof value !== 'string' || value.length > composeLimits[key] || (key === 'title' && !value.trim()))
        throw Error(labelsByKey[key] + ' 입력 내용을 확인하세요.');
      draft[key] = value;
    }
    const refs = [draft.purpose && '요약', draft.preparation && '미결', draft.request && '추천안'].filter(Boolean);
    draft.sources.title = '토론 #' + id + ' 최종 보고' + (refs.length ? ' · ' + refs.join('·') : '');
    start();
    u.d = draft;
    u.dirty = true;
  }
  function details(d, existing = false) {
    const result = checkCompose(d);
    return {
      ...result,
      errors: [
        ...new Set(
          [...result.errors, ...composePlan(d).conflicts, !existing && unsupported(d)].filter(Boolean),
        ),
      ],
    };
  }
  function pretty(value, key) {
    if (value == null || value === '') return '미정';
    if (key === 'items' && Array.isArray(value))
      return (
        value
          .map(
            (v) =>
              `${v.name} · ${amount(v.quantity)}${v.unit || ''} × ${money(v.price)} = ${money(v.price * v.quantity)}`,
          )
          .join('\n') || '미정'
      );
    if (key === 'budget') return money(value);
    if (key === 'capacity') return value ? amount(value) + '명' : '미정';
    if (typeof value === 'boolean') return value ? '확정' : '미정';
    if (Array.isArray(value)) return value.map((k) => names[k] || formatNames[k] || k).join(', ') || '없음';
    if (typeof value === 'object')
      return Object.entries(value)
        .map(([k, v]) => (labelsByKey[k] || k) + ' · ' + pretty(v))
        .join('\n');
    return String(value);
  }
  function values(data, keys = Object.keys(data || {})) {
    return `<dl class="cp-values">${keys.map((k) => `<dt>${h(labelsByKey[k] || k)}</dt><dd>${h(pretty(data[k], k))}</dd>`).join('')}</dl>`;
  }
  function fact(k) {
    const d = u.d;
    const type = { date: 'date', time: 'time', capacity: 'number', budget: 'number' }[k] || 'text';
    const attrs = {
      title: 'maxlength="90" placeholder="예: 시민 AI 교육"',
      place: 'maxlength="120" placeholder="예: 가온홀 2층"',
      capacity: 'min="1" max="999999" step="1" inputmode="numeric" placeholder="예: 40"',
      budget: 'min="0" max="999999999999" step="1" inputmode="numeric" placeholder="예: 3000000"',
      registration: 'maxlength="180" placeholder="예: 행사 당일 안내 데스크에서 접수"',
    };
    return `<div class="cp-fact cp-fact-${k}">
      ${field('d.' + k, factLabel(k), attrs[k] || '', d[k] ?? '', type)}
      ${check(`confirmed.${k}`, '확정', d.confirmed[k], false, labelsByKey[k])}</div>`;
  }
  const factLabel = (k) => labelsByKey[k] + (k === 'budget' ? ' (원)' : k === 'capacity' ? ' (명)' : '');
  const sureCount = () => `${facts.filter((k) => u.d.confirmed[k]).length} / ${facts.length} 확정`;
  function originNote() {
    const kinds = [...new Set(facts.map((k) => u.d.sources[k]?.trim() || ''))];
    return kinds.includes('') ? '비어 있는 칸이 있어요' : kinds.length > 1 ? kinds.length + '가지' : h(kinds[0]);
  }
  // 출처는 대부분 ‘직접 입력’이라 칸마다 붙이지 않고 한곳에 모아 접어 둔다. 토론에서 온 값이 있으면 펼쳐서 보인다.
  function sourceFold() {
    return fold(
      'sources',
      `출처 <small id="cp-origin">${originNote()}</small>`,
      `<p>어디서 본 값인지 적어 둡니다. 예: 3월 회의 자료. 출처를 고치면 ‘확정’은 다시 표시하세요.</p>
      <div class="cp-edit-grid">${facts
        .map((k) => field('sources.' + k, labelsByKey[k], `maxlength="160" aria-label="${h(labelsByKey[k])} 출처"`, u.d.sources[k]))
        .join('')}</div>`,
      debateSource(u.d),
    );
  }
  function quantityAction(v, i) {
    const capacity = u.d.capacity;
    const undo = u.quantityUndo?.row === v;
    if (undo)
      return button('수량 되돌리기', 'undo-capacity', i, 'flat cp-match');
    if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 999999 || capacity === v.quantity)
      return '';
    return button('정원에 맞추기', 'use-capacity', i, 'flat cp-match');
  }
  function costLine(v, i) {
    const cell = (name, label, attributes, value, type = 'text') =>
      `<label class="cp-field cp-c-${name}"><span>${label}</span><input type="${type}" autocomplete="off" spellcheck="false" data-cp="items.${i}.${name}" value="${h(value)}" ${attributes}></label>`;
    return `<div class="cp-cost">
      ${cell('name', '항목', 'maxlength="40" placeholder="예: 교재비"', v.name)}
      ${cell('quantity', '수량', 'inputmode="numeric" min="1" max="999999"', v.quantity || '', 'number')}
      ${cell('unit', '단위', 'maxlength="8" placeholder="부"', v.unit)}
      ${cell('price', '단가 (원)', 'inputmode="numeric" min="0" max="999999999999"', v.price, 'number')}
      <div class="cp-cost-price"><span>금액</span><b id="cp-sum-${i}">${money(v.quantity * v.price)}</b></div>
      ${action('', 'compose-op', 'close', 'icon', `data-value="remove" data-id="${i}" aria-label="${i + 1}번째 항목 삭제" title="삭제"`)}
      <div class="cp-match-slot" id="cp-match-${i}">${quantityAction(v,i)}</div></div>`;
  }
  // 합계를 가장 크게, 예산 한도에서 얼마나 썼는지는 막대로 보인다.
  function totals(c) {
    const { budget } = u.d;
    const limit = Number.isSafeInteger(budget) && budget > 0;
    return `<div class="cp-total${c.excess ? ' cp-neg' : ''}"><span>합계 <b>${money(c.total)}</b></span>${limit ? `<small>예산 한도 ${money(budget)}</small>` : ''}</div>
      ${limit ? `<progress class="${c.excess ? 'is-over' : ''}" max="${budget}" value="${Math.min(c.total, budget)}" aria-label="예산 한도에서 쓴 금액"></progress>` : ''}
      <div class="cp-rest">${[
        ['잔액', c.balance],
        ...(c.excess ? [['초과액', c.excess]] : []),
        ['1인당', c.perPerson],
      ]
        .map(([k, n]) => `<span${c.excess && k !== '1인당' ? ' class="cp-neg"' : ''}>${k} <b>${money(n)}</b></span>`)
        .join('')}</div>`;
  }
  // 무엇이 만들어지는지 그림으로 먼저 보이고, 눌러서 고른다.
  function outputOptions() {
    const all = formats.every(available);
    const chosen = u.d.formats;
    return `<section class="cp-docs">
      <div class="cp-head"><h2>만들 문서</h2><div class="cp-actions">
        ${button('기본 3종', 'formats', 'basic', 'flat')}${button('6종 모두 선택', 'formats', 'all', 'flat', '', !all)}</div></div>
      <p class="cp-intro">필요한 문서를 고르고, 아래에 행사 정보를 적으세요.</p>
      <div class="cp-doc-list">${formats
        .map((k) => {
          const checked = chosen.includes(k),
            enabled = available(k);
          return `<label class="cp-doc">${sketch(k)}<b>${formatNames[k]}</b><small>${enabled ? fileKinds[k] : '지금은 못 만듦'}</small>
          <input type="checkbox" data-cp="formats.${k}"${checked ? ' checked' : !enabled ? ' disabled' : ''}></label>`;
        })
        .join('')}</div>
      <div id="cp-compat">${verificationNote(chosen, true)}</div>
      ${!all ? note('추가 형식 제작이 잠시 멈췄습니다. 다른 형식으로 바꿔 만들지는 않습니다. 이미 저장한 파일은 계속 열 수 있습니다.') : ''}
      ${button('미리보기와 저장으로 이동', 'tools', '', 'flat cp-jump')}
    </section>`;
  }
  function validation(c, link = false) {
    if (!u.dirty && !u.p)
      return '<p>공통 정보와 예산 내역은 어떤 문서든 필요합니다. 빈칸이 있어도 초안은 저장할 수 있습니다.</p>';
    if (!c.errors.length)
      return note('필수 입력과 예산을 확인했습니다. 문안 속 사실은 마지막 파일과 한 번 더 견주어 보세요.', 'ok');
    const anchor = link && c.errors.some((msg) => msg.startsWith('안내문'))
      ? button('안내 문안 수정', 'edit-notice', '', 'light') : '';
    return message(`<b>파일을 만들기 전에 확인할 것 ${c.errors.length}가지</b>${bullets(c.errors)}${anchor}`, 'warn');
  }
  const planLine = (steps, label) =>
    threadLine(
      [
        ...steps.map((s) => ({ role: s.role, title: names[s.role], note: h(s.label), state: s.state })),
        { role: 'owner', title: '나', note: '확인하고 승인', state: steps.length && steps.every((s) => s.state === 'done') ? 'now' : '' },
      ],
      label,
    );
  function localPlan() {
    const plan = composePlan(u.d);
    return `${plan.steps.length ? planLine(plan.steps, '제안하는 순서') : '<p><b>직접 만들기</b>를 제안합니다.</p>'}
      ${bullets(plan.reasons)}<p>저장한 뒤 ‘담당 협업’에서 맡길 일과 보여 줄 항목을 따로 고릅니다.</p>`;
  }
  function adopted(p) {
    const answers = p?.steps.filter((s) => s.status === 'done' && s.result);
    if (!answers?.length) return '';
    return group(
      '채택한 초안',
      answers
        .map((s, i) =>
          fold(
            'adopted-' + i,
            `${avatar(s.role)} ${names[s.role]} · ${h(s.label)}`,
            `<div class="cp-paper" id="cp-answer-${i}">${h(s.result)}</div>
        ${action('채택 원문 복사', 'copy', 'copy', 'light', `data-target="cp-answer-${i}"`)}`,
          ),
        )
        .join(''),
      '필요한 내용을 복사해 아래 자료에 옮기세요.',
    );
  }
  const saveLabel = (p) => (p ? '변경 내용 저장' : '이음에 초안 저장');
  function edit() {
    const d = u.d,
      c = details(d),
      p = u.p;
    const operation = [
      ['purpose', '예: 일상에서 AI를 안전하게 쓰는 방법을 배웁니다.'],
      ['audience', '예: AI를 처음 배우는 시민'],
      ['schedule', '시간 순서대로 한 줄씩 적으세요.\n예: 14:00 환영 인사'],
      ['preparation', '예: 접수대, 좌석, 교재'],
      ['manager', '예: 시민교육팀'],
    ];
    return `${debateSource(d) ? note('토론 내용을 가져왔습니다. 행사명 출처와 문안을 확인하고, 비서에게 맡기기 전에 개인정보와 내부 의견을 지우세요.', 'warn') : ''}
    ${adopted(p)}
    ${outputOptions()}
    <div class="cp-layout"><div class="cp-main">
      ${group(
        '공통 정보',
        `<div class="cp-facts">${facts.map(fact).join('')}</div>
        <div class="cp-actions">${button('입력한 값 모두 확정', 'confirm-facts', '', 'light', 'check')}</div>
        ${sourceFold()}`,
        '모든 문서에 똑같이 들어갑니다. 맞는 값인지 확인한 칸에만 ‘확정’을 표시하세요. 빈칸은 ‘미정’으로 남습니다.',
        `<span id="cp-sure" class="cp-sure">${sureCount()}</span>`,
      )}
      ${group(
        '예산 내역',
        `<div class="cp-costs">${d.items.map(costLine).join('')}</div>
        ${button('항목 추가', 'add', '', 'light', 'plus', d.items.length >= 30)}
        <div class="cp-totals" id="cp-totals">${totals(c)}</div>`,
        '교재처럼 한 사람에 하나씩 주는 것은 수량을 정원에 맞출 수 있습니다. 정원을 바꿔도 수량은 저절로 바뀌지 않습니다.',
      )}
      ${group(
        '운영계획서',
        `<div class="cp-edit-grid">${operation
          .map(([k, hint]) => area('d.' + k, labelsByKey[k], d[k], 800, { schedule: 4, audience: 1, manager: 1 }[k] || 2, hint))
          .join('')}</div>`,
        '운영계획서와 결재용 계획서, 발표자료에 들어갈 내용입니다.',
      )}
      ${group(
        '참가 안내문',
        area('d.notice', '안내 문안', d.notice, 800, 4, '예: 시작 10분 전까지 오세요.'),
        '행사명·날짜·장소·정원·신청 방법은 공통 정보에서 가져옵니다. 더 알릴 말만 적으세요.',
      )}
      ${fold(
        'helpers',
        '비서에게 나눠 맡기기 <small>안 해도 됩니다</small>',
        `<p>혼자 만들 때는 비워 두세요. 여기서 비서를 골라도 자료가 바로 보내지지는 않습니다.</p>` +
          area('d.request', '추가 요청과 제외 조건', d.request, 2000, 3, '예: 예산만 봐 주세요. 밖으로 보내지는 마세요.') +
          `<div class="cp-edit-grid">${['requestedRoles', 'excludedRoles']
            .map(
              (key, i) =>
                `<fieldset><legend>${i ? '뺄 비서' : '꼭 맡길 비서'}</legend><div class="cp-actions">${labels
                  .map((k) => check(key + '.' + k, names[k], d[key]?.includes(k)))
                  .join('')}</div></fieldset>`,
            )
            .join('')}</div>
        <h3>이렇게 나누면 어때요</h3><div id="cp-plan">${localPlan()}</div>`,
        debateSource(d) && !!d.request,
      )}
    </div><div class="cp-rail">
      ${panel(
        '미리보기와 내려받기',
        `<div id="cp-validation" aria-live="polite">${validation(c, true)}</div>
        <div class="cp-stack">
          ${button('이 기기에서 미리보기', 'preview', '', 'light', 'paper')}
          ${button(saveLabel(p), 'save')}
        </div>
        <div id="cp-local">${localFiles()}</div>
        <p class="cp-foot">${icon('lock')}<span>저장하기 전에는 이 창에만 남습니다. 창을 닫으면 사라집니다.${p ? ' 다시 저장하면 파일 만들기와 승인을 다시 해야 하고, 채택하지 않은 일이 남아 있으면 맡긴 일도 처음으로 돌아갑니다.' : ''}</span></p>`,
      )}
    </div></div>
    ${fold('check', '제작 환경 점검 <small>파일이 이상할 때</small>', `<div id="cp-diagnostic" aria-live="polite">${diagnosticPanel()}</div>`)}`;
  }
  // Use a deterministic example only. The sample and all observed metrics are
  // independent of the user's draft, file selection, projects and account.
  const diagnosticLimit = 8 * 1024 * 1024;
  function diagnosticFormats() {
    return (u.p?.extensions ?? state?.extensions) === false ? basicFormats : formats;
  }
  function diagnosticPanel() {
    const kinds = diagnosticFormats();
    const result = u.diagnostic;
    const active = !!result?.controller;
    const controls = active
      ? button('점검 중단', 'diagnostic-stop')
      : button(result ? '다시 점검' : '점검 시작', 'diagnostic');
    const report =
      !active && result?.lines.length
        ? `${more(
            '점검 기록과 파일 크기',
            `<pre id="cp-diagnostic-report">${h(result.lines.join('\n'))}</pre>
        ${action('점검 기록 복사', 'copy', 'copy', 'light', 'data-target="cp-diagnostic-report"')}`,
          )}`
        : '';
    return `<p>${kinds === basicFormats ? '추가 형식이 중지되어 기본 3종' : '6종'} 예시를 이 기기에서 만들고, 서버가 만든 예시와 똑같은지 비교합니다. 작성 중인 내용은 보내지 않습니다.</p>
      ${result ? note(result.message, result.tone) + report : ''}
      <div class="cp-actions">${controls}</div>
      <p class="cp-foot"><span>파일마다 8 MiB까지 비교합니다. 기기 사양이나 점검 기록을 모으지 않습니다.</span></p>`;
  }
  class DiagnosticIssue extends Error {}
  async function exampleArchive(response) {
    if (response.status === 503) {
      throw new DiagnosticIssue(
        '서버가 예시 제작을 중지했습니다. 형식을 바꾸지 않았습니다. 복구 후 다시 점검하세요.',
      );
    }
    if (response.status !== 200 || !/^application\/zip(?:;|$)/i.test(response.headers.get('Content-Type')))
      throw Error();
    const overflow = () => {
      throw new DiagnosticIssue(
        '서버 예시가 8 MiB를 초과해 수신을 중단했습니다. 파일 크기를 확인한 뒤 다시 점검하세요.',
      );
    };
    if (Number(response.headers.get('Content-Length')) > diagnosticLimit) overflow();
    // Limit the decoded bytes even when the server omits Content-Length.
    const reader = response.body.getReader();
    const parts = [];
    let bytes = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > diagnosticLimit) overflow();
        parts.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    if (!bytes) throw Error();
    return new Blob(parts);
  }
  async function diagnose() {
    if (u.page !== 'edit' || u.diagnostic?.controller) return;
    const session = u;
    const kinds = diagnosticFormats();
    const lines = [`시민 AI 교육 예시 ${kinds.length}종 · ${new Date().toISOString()}`];
    const result = (u.diagnostic = { lines, message: '이 기기에서 예시를 만드는 중입니다.' });
    const current = () => u === session && role === session.role && isOwner() && mode === 'compose';
    const show = () => {
      if (!current() || u.page !== 'edit') return;
      const panel = $('#cp-diagnostic');
      if (panel) panel.innerHTML = diagnosticPanel();
    };
    const now = () => globalThis.performance?.now?.() ?? Date.now();
    const since = (t) => Math.max(0, Math.round(now() - t)) + ' ms';
    let timer, remoteStart;
    try {
      result.controller = new AbortController();
      show();
      const start = now();
      const sample = { ...composeExample(), formats: [...kinds] };
      const files = await composeBundle(sample);
      if (!current() || result.controller.signal.aborted) throw Error();
      const zip = files.find((f) => f.format === 'zip');
      if (
        !zip ||
        setIssue(sample, files) ||
        files.some((f) => !f.size || f.size > diagnosticLimit || f.size !== f.data.byteLength)
      )
        throw new DiagnosticIssue(
          '기기 예시 파일의 구성이나 8 MiB 한도를 확인할 수 없습니다. 다른 브라우저에서 다시 점검하세요.',
        );
      const localTime = since(start);
      lines.push('기기 제작 · ' + localTime);
      for (const file of files) lines.push(`${file.format.toUpperCase()} · ${amount(file.size)}바이트`);
      lines.push('기기 ZIP SHA-256 · ' + zip.sha256);
      result.message = '서버 예시를 받아 대조하는 중입니다.';
      show();
      timer = setTimeout(() => {
        result.timedOut = true;
        result.controller.abort();
      }, 20000);
      remoteStart = now();
      const path = kinds === basicFormats ? '/examples/education.zip' : '/examples/education-all.zip';
      const response = await fetch(path, {
        method: 'GET',
        cache: 'no-store',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: result.controller.signal,
      });
      const archive = await exampleArchive(response);
      clearTimeout(timer);
      const roundTrip = since(remoteStart);
      lines.push('서버 왕복 · ' + roundTrip, '서버 ZIP · ' + amount(archive.size) + '바이트');
      const digest = await crypto.subtle.digest('SHA-256', await archive.arrayBuffer());
      if (result.controller.signal.aborted) throw Error();
      const hash = [...new Uint8Array(digest)].map((v) => v.toString(16).padStart(2, '0')).join('');
      lines.push('서버 ZIP SHA-256 · ' + hash);
      const match = zip.size === archive.size && zip.sha256 === hash;
      result.tone = match ? 'ok' : 'warn';
      result.message = match
        ? `예시 ${kinds.length}종의 ZIP이 일치합니다. 기기 제작 ${localTime} · 서버 왕복 ${roundTrip}`
        : 'ZIP이 일치하지 않습니다. 원래 입력을 보관하고 앱과 서버 버전을 확인한 뒤 다시 점검하세요.';
    } catch (e) {
      result.tone = 'warn';
      if (result.timedOut)
        result.message = '20초 안에 서버 응답을 받지 못했습니다. 연결을 확인한 뒤 다시 점검하세요.';
      else if (result.controller?.signal.aborted)
        result.message = '점검을 중단했습니다. 작성 중인 자료는 그대로입니다.';
      else if (e instanceof DiagnosticIssue) result.message = e.message;
      else if (remoteStart === undefined)
        result.message = '기기에서 예시를 만들지 못했습니다. 최신 브라우저에서 다시 점검하세요.';
      else
        result.message =
          '서버 예시를 확인하지 못했습니다. 계정 연결과 인터넷 상태를 확인한 뒤 다시 점검하세요.';
      result.controller?.abort();
    } finally {
      clearTimeout(timer);
      delete result.controller;
      lines.push(result.message);
      show();
    }
  }
  const completeSteps = (p) => p.steps.every((s) => s.status === 'done');
  const canUseAnswers = (p) =>
    !p.applied &&
    completeSteps(p) &&
    p.status !== 'final' &&
    !!(accepted(p, 'docx', 'duet') || accepted(p, 'pdf', 'muse') || accepted(p, 'report', 'pickle'));
  function accepted(p, id, role) {
    return p.steps.find((s) => s.id === id && s.role === role && s.status === 'done')?.result || '';
  }
  function renderedInput(p) {
    const data = { ...p.input };
    for (const key of ['schedule', 'notice']) {
      const value = p.rendered_fields?.[key];
      if (typeof value === 'string') data[key] = value;
    }
    return data;
  }
  // A previous report, a returned step or a changed draft must never prefill a new decision.
  function reportDraft(p) {
    return p.report && p.report === p.accepted_report && p.report === accepted(p, 'report', 'pickle').trim()
      ? p.report
      : '';
  }
  function sourceReview(p) {
    const data = renderedInput(p),
      changed = p.rendered_fields;
    return (
      (changed?.schedule || changed?.notice
        ? note('채택한 답변을 반영한 검토본입니다. 자료 입력에는 원문이 남아 있습니다.')
        : '') +
      noticeCompare(data, changed?.notice ? p.input : p.previous) +
      (changed?.schedule ? '<h3>운영 순서 대조</h3>' + diffNotice(p.input.schedule, data.schedule) : '') +
      (reportDraft(p) ? `<h3>피클 보고 초안</h3><div class="cp-paper">${h(p.report)}</div>` : '')
    );
  }
  function acceptedButton(p) {
    return canUseAnswers(p)
      ? button('채택한 결과로 바로 제작', 'render-accepted', '', 'primary', 'paper', !!unsupported(p.input))
      : '';
  }
  function renderAccepted(p) {
    if (!canUseAnswers(p) || u.dirty)
      throw Error('입력을 저장하고 모든 단계의 초안을 채택한 뒤 다시 시도하세요.');
    if (unsupported(p.input)) throw Error(unsupported(p.input));
    const schedule = accepted(p, 'docx', 'duet'),
      notice = accepted(p, 'pdf', 'muse'),
      report = accepted(p, 'report', 'pickle');
    const data = { ...p.input, schedule: schedule || p.input.schedule, notice: notice || p.input.notice };
    const issues = details(data).errors;
    if (issues.length)
      throw Error(
        '채택한 문구를 그대로 반영할 수 없습니다. ' + issues.join(' ') + ' 자료 입력에서 직접 다듬어 주세요.',
      );
    prompt(
      '채택한 결과로 바로 제작',
      note(
        '아래 항목만 반영해 검토 파일을 만듭니다. 원래 입력과 예산 내역은 그대로 보관하며 파일 승인과 최종 확정은 별도로 진행합니다.',
      ) +
        (schedule
          ? '<h3>듀엣 · 운영 순서 교체</h3>' + diffNotice(p.input.schedule, schedule)
          : '<p>운영 순서는 입력한 내용을 유지합니다.</p>') +
        (notice
          ? '<h3>뮤즈 · 안내 문안 교체</h3>' + diffNotice(p.input.notice, notice)
          : '<p>안내 문안은 입력한 내용을 유지합니다.</p>') +
        (report
          ? `<h3>피클 · 확정 보고 초안</h3><div class="cp-paper">${h(report)}</div>`
          : '<p>확정 보고는 검수 후 직접 작성하세요.</p>') +
        (p.artifacts.length ? note('이전 검토본과 승인은 다시 사용할 수 없습니다.', 'warn') : ''),
      '위 내용으로 검토 파일 만들기',
      () =>
        mutate('render', { use_accepted: true }, 'proof', '채택한 결과를 반영했습니다. 원문과 대조하세요.'),
    );
  }
  function diffNotice(before, after) {
    if (before === after) return `<div class="cp-paper">${h(after || '추가 문안 없음')}</div>`;
    const a = [...(before || '')],
      b = [...(after || '')];
    let start = 0,
      end = 0;
    while (start < Math.min(a.length, b.length) && a[start] === b[start]) start++;
    while (end < Math.min(a.length, b.length) - start && a[a.length - end - 1] === b[b.length - end - 1])
      end++;
    const mark = (x) =>
      h(x.slice(0, start).join('')) +
      '<mark>' +
      h(x.slice(start, x.length - end).join('')) +
      '</mark>' +
      h(x.slice(x.length - end).join(''));
    return `<div class="cp-compare"><div><b>이전 문안</b><div class="cp-paper">${mark(a) || '없음'}</div></div>
      <div><b>확인할 문안</b><div class="cp-paper">${mark(b) || '없음'}</div></div></div>`;
  }
  function noticeCompare(d, before, includeAll = true) {
    const changed = before && facts.filter((k) => before[k] !== d[k]);
    return `${values(d, facts)}
      <h3>안내 문안</h3>${diffNotice(before ? before.notice : d.notice, d.notice)}
      ${changed?.length ? more(`바꾸기 전 공통 정보 ${changed.length}개`, values(before, changed)) : ''}
      ${
        includeAll
          ? more(
              '나머지 입력 내용과 출처 모두 보기',
              values(d, ['purpose', 'audience', 'schedule', 'preparation', 'manager', 'items', 'sources', 'confirmed']),
            )
          : ''
      }`;
  }
  function setIssue(input, files) {
    const kinds = files.map((a) => a.format);
    const missing = input.formats.filter((k) => !kinds.includes(k));
    if (missing.length)
      return (
        missing.map((k) => k.toUpperCase()).join(' · ') +
        ' 파일이 없습니다. 선택한 형식을 모두 다시 제작한 뒤 승인하세요.'
      );
    if (
      !input.formats.length ||
      new Set(kinds).size !== kinds.length ||
      kinds.some((k) => k !== 'zip' && !input.formats.includes(k))
    )
      return '선택한 형식과 파일 구성이 다릅니다. 자료와 제작 형식을 다시 확인하세요.';
    return '';
  }
  function fileRows(files, kind) {
    return `<div class="cp-files">${files
      .map(
        (a, i) => `<div class="cp-file">
        ${sketch(a.format)}<div class="cp-file-name"><b>${h(formatNames[a.format] || a.format.toUpperCase())}</b>
          <small>${h(a.name)}</small><small>${kind === 'local' ? '기기 초안' : `파일 #${Number(a.artifact_id)} · 버전 ${Number(a.version)}`} · ${h(fileSize(a.size))}</small></div>
        <div class="cp-actions">
        ${a.format === 'png' ? button('PNG 미리보기', kind === 'local' ? 'poster-local' : 'poster', i, 'light') : ''}
        ${button(a.format === 'zip' ? 'ZIP 다운로드' : '다운로드', kind === 'local' ? 'download-local' : 'download', i, 'light', 'download')}
        ${kind === 'final' && formats.includes(a.format) ? button('자료실에 복사', 'copy-file', i, 'light', 'folder') : ''}</div>
      ${
        kind === 'inspect'
          ? check(
              `inspected.${i}`,
              a.format === 'zip'
                ? '압축을 풀어 원본과 명세를 확인했습니다.'
                : {
                    docx: '표와 운영 순서, 날짜를 확인했습니다.',
                    xlsx: '수량과 단가, 합계와 잔액을 확인했습니다.',
                    pdf: '한글과 공통 정보, 승인 문안을 확인했습니다.',
                    hwpx: '한글 문단과 결재란, 표와 쪽 나눔을 확인했습니다.',
                    pptx: '슬라이드 제목과 표, 글자 잘림 여부를 확인했습니다.',
                    png: '포스터에서 제목, 날짜, 정원과 신청 방법을 확인했습니다.',
                  }[a.format],
              u.inspected.includes(a.sha256),
            )
          : ''
      }</div>`,
      )
      .join('')}</div>
      ${fold(
        'hash-' + kind,
        '파일 확인 값 <small>SHA-256</small>',
        `<p>내려받은 파일이 처음 만든 그대로인지 견주어 볼 때 씁니다.</p><dl class="cp-hash">${files
          .map((a) => `<dt>${h(a.name)}</dt><dd><code>${h(a.sha256)}</code></dd>`)
          .join('')}</dl>`,
      )}`;
  }
  function localFiles() {
    if (!u.previews.length) return '';
    return `<h3>기기에서 만든 초안</h3>
      <p>직접 살펴볼 때 쓰는 초안입니다. 이음에 저장하거나 승인한 파일은 아닙니다.</p>
      ${posterThumbnail(u.previews)}${fileRows(u.previews, 'local')}`;
  }
  function approved(p) {
    return ['approved', 'final'].includes(p.status) && !!p.digest && p.approval?.digest === p.digest;
  }
  function digest(p) {
    return more('승인 대상 확인 값', `<code>${h(p.digest)}</code>`);
  }
  function recipientSummary(p) {
    return (
      `<p>검토 파일과 압축본은 관리자만 내려받을 수 있습니다.</p>` +
      (p.steps.length
        ? p.steps
            .map((s) =>
              more(
                `${avatar(s.role)} ${h(names[s.role])} · ${h(s.label)} <small>보여 준 항목 ${s.fields.length}개</small>`,
                `${p.applied ? note('바꾸기 전 입력에서 ' + s.fields.map((k) => labelsByKey[k] || k).join(' · ') + ' 항목을 보여 주었습니다.') : values(p.input, s.fields)}
        ${
          s.share
            ? `<b>승인한 발췌문</b><div class="cp-paper">${h(s.share)}</div>
          ${bullets(p.steps.filter((a) => s.receivers?.includes(a.id)).map((a) => names[a.role] + ' · ' + a.label))}`
            : ''
        }`,
              ),
            )
            .join('')
        : note('직접 만드는 중입니다. 자료를 받은 비서가 없습니다.', 'ok'))
    );
  }
  function proof(p) {
    const c = details(renderedInput(p), !!p.artifacts.length),
      files = p.artifacts,
      done = p.status === 'final';
    const issue = files.length ? setIssue(p.input, files) : '';
    const blocked = !!issue || c.errors.length > 0 || !completeSteps(p) || !!writeBlock('render');
    const making = files.length
      ? (issue
          ? note(issue, 'warn') +
            (!done && !unsupported(p.input) ? button('다시 제작', 'render', '', 'light', 'refresh') : '')
          : '') + fileRows(files, 'review')
      : `${blocked ? '' : `<p>고른 문서와 압축본(ZIP)을 이음의 비공개 공간에 만듭니다. 관리자만 볼 수 있습니다.</p>`}
          <div class="cp-makes">${p.input.formats.map((k) => `<span>${sketch(k)}<small>${formatNames[k]}</small></span>`).join('')}</div>
          <div class="cp-actions">${button(canUseAnswers(p) ? '입력한 자료로 제작' : '검토 파일 만들기', 'render', '', canUseAnswers(p) ? 'light' : 'primary', 'paper', blocked)}${acceptedButton(p)}</div>`;
    return `<div class="cp-layout"><div class="cp-main">
      ${group(
        '검토 파일',
        making + verificationNote(p.input.formats),
        files.length ? '내려받아 열어 보고, 아래 원문과 같은지 확인하세요.' : '',
      )}
      ${group(
        '원문 대조',
        sourceReview(p) + fold('shared', '누가 무엇을 볼 수 있나', recipientSummary(p)),
        `파일에 들어가는 내용입니다(입력 버전 ${p.input_version}). 바뀐 문안이 있으면 이전 내용과 나란히 보입니다.`,
      )}
    </div><div class="cp-rail">
      ${panel(
        '승인',
        `<p>${statuses(p.status)}${p.approval ? ` <small>${h(dateLabel(p.approval.at))} · 입력 버전 ${p.input_version}</small>` : ''}</p>
        ${!done && c.errors.length ? validation(c) + button('자료 수정', 'page', 'edit') : ''}
        ${!completeSteps(p) ? note('비서가 낸 초안을 보고 채택하거나, 직접 만들기로 바꾸세요.', 'warn') + button('협업 보기', 'page', 'assign') : ''}
        ${p.reason && !files.length ? note(p.reason, 'warn') : ''}
        ${bullets((p.warnings || []).filter((w) => !c.errors.includes(w)))}
        ${files.length && !blocked && !done && !approved(p) ? '<p>파일이 원문과 같으면 승인하세요. 승인한 뒤에 확정할 수 있습니다.</p>' : ''}
        <div class="cp-stack">${
          done || approved(p)
            ? button(done ? '확정 파일 보기' : '검수·확정으로 이동', 'page', 'finish', 'primary')
            : files.length
              ? button('문안과 파일 승인', 'approve', '', 'primary', 'check', blocked)
              : !blocked
                ? '<p>검토 파일을 만들면 여기서 승인할 수 있습니다.</p>'
                : ''
        }</div>
        ${
          !done && files.length
            ? fold(
                'reject',
                approved(p) ? '승인 철회' : '반려하기',
                `${area('reason', '사유', u.reason || '', 1000, 2, '다시 볼 부분을 적어 주세요.')}
          ${button(approved(p) ? '승인 철회' : '검토본 반려', approved(p) ? 'revoke' : 'reject', '', 'light')}`,
                !!u.reason,
              )
            : ''
        }
        ${files.length ? digest(p) : ''}`,
      )}
    </div></div>`;
  }
  function finish(p) {
    const done = p.status === 'final',
      files = p.artifacts,
      zip = files.some((a) => a.format === 'zip');
    const valid = approved(p) && zip && completeSteps(p) && !setIssue(p.input, files);
    const report = done ? p.report : (u.report ?? reportDraft(p));
    return `<div class="cp-layout"><div class="cp-main">
      ${group(
        done ? '확정 파일' : '파일별 검수',
        `${u.copied ? note(u.copied, 'ok') : ''}
        ${files.length && setIssue(p.input, files) ? note(setIssue(p.input, files), 'warn') : ''}
        ${files.length ? fileRows(files, done ? 'final' : valid ? 'inspect' : 'review') : note('아직 만든 파일이 없습니다. ‘문안과 파일 승인’에서 먼저 만드세요.')}
        ${files.length && !zip ? note('압축본을 만들 수 없습니다. 원본은 하나씩 받고, 자료를 나누거나 용량을 줄인 뒤 다시 제작하세요.', 'warn') : ''}
        ${verificationNote(p.input.formats)}`,
        done
          ? '확정한 버전의 원본과 압축본입니다.'
          : files.length ? '파일을 하나씩 열어 보고, 확인한 것에 표시하세요.' : '',
      )}
      ${done ? group('확정 보고', `<div class="cp-paper">${h(report)}</div>`) : ''}
    </div><div class="cp-rail">${panel(
      done ? '제작 완료' : '관리자 최종 확인',
      `<p>${statuses(p.status)} <small>입력 버전 ${p.input_version} · ${h(dateLabel(p.updated))}</small></p>
        ${p.warnings?.length ? bullets(p.warnings) : ''}
        ${
          done
            ? note('새 제작에는 확정본의 운영 순서와 안내 문안을 포함한 입력 자료만 복사됩니다. 맡길 비서와 공유·승인·보고는 새로 정하세요.', 'ok') +
              `<div class="cp-stack">${button('새 제작으로 복사', 'clone', '', 'light', 'copy')}</div>`
            : valid
              ? `${reportDraft(p) ? note('피클이 낸 초안을 읽고, 확정할 보고를 직접 다듬어 주세요.') : ''}
            ${area('report', '확정 보고', report, 20000, 5, '검수 결과와 남은 결정 사항을 적으세요.')}
            <p id="cp-count" role="status">${u.inspected.length} / ${files.length}개 확인</p>
            <div class="cp-stack">${button('최종 확정', 'finalize', '', 'primary', 'check')}</div>`
              : note('검토 파일과 승인을 먼저 확인하세요.', 'warn') +
                `<div class="cp-stack">${button('문안과 파일 승인으로 이동', 'page', 'proof', 'primary')}</div>`
        }${digest(p)}`,
    )}
    </div></div>`;
  }
  function historyView(p) {
    const actions = {
      create: '제작 시작',
      save: '초안 저장',
      apply: '채택 결과 반영',
      assign: '맡긴 일 변경',
      capability: '비서 사용 확인 변경',
      approve: '문안과 파일 승인',
      revoke: '승인 철회',
      reject: '검토본 반려',
      render: '검토 파일 만들기',
      finalize: '최종 확정',
      'finalize-set': '최종 확정',
      submit: '비서 초안 제출',
      issue: '문제 보고',
      next: '재시도 확인',
      return: '초안 반려',
      accept: '초안 채택',
    };
    return (
      group(
        '버전 기록',
        p.events.length
          ? `<ol class="cp-log">${p.events
              .map(
                (e) => `<li>${avatar(Object.hasOwn(names, e.role) ? e.role : 'owner')}<b>${h(actions[e.action] || e.action)}</b>
        <span>${h(names[e.role] || e.role)}${e.version != null ? ' · 버전 ' + Number(e.version) : ''}</span>
        <time>${h(dateLabel(e.at))}</time></li>`,
              )
              .join('')}</ol>`
          : '<p>아직 기록이 없습니다.</p>',
        '누가 언제 무엇을 했는지 남은 기록입니다. 시각은 한국 시간입니다.',
      ) + (p.previous ? fold('previous', '직전 입력 자료', values(p.previous, Object.keys(labelsByKey))) : '')
    );
  }
  function ability(p, k) {
    const c = p.capabilities?.[k];
    if (!p.connected?.[k]) return '연결 확인 필요';
    if (!c?.allowed || !c?.read || !c?.submit) return '사용 확인 필요';
    if (c.cost !== 'free') return '비용 확인 필요';
    if (!(c.remaining > 0)) return '남은 횟수 부족';
    if (!(Date.parse(c.expires) > Date.now())) return '유효기간 확인 필요';
    return '';
  }
  function capability(p, k) {
    const current = p.capabilities?.[k],
      cap = u.qualifications[k] || {},
      message = ability(p, k);
    return fold(
      'cap-' + k,
      `${avatar(k)} ${names[k]} ${message ? tag(message) : tag('맡길 수 있음', 'ok')}`,
      `${current?.allowed ? `<p>남은 횟수 ${Number(current.remaining)}회 · ${h(dateLabel(current.expires))}까지<br>${h(current.method)}</p>` : ''}
      ${
        !p.connected?.[k]
          ? '<p>‘비서 연결’에서 이 비서의 연결을 먼저 확인하세요.</p>'
          : `<p>그 비서의 앱에서 직접 본 값만 적으세요. 초안을 하나 낼 때마다 1회씩 줄어듭니다. 비용이나 남은 횟수를 잘 모르면 맡기지 마세요.</p>
      <div class="cp-edit-grid">${field('cap.' + k + '.remaining', '쓸 수 있는 횟수', 'min="1" max="999999" step="1" inputmode="numeric"', cap.remaining || '', 'number')}
      ${field('cap.' + k + '.expires', '언제까지 쓸 수 있나요 (기기 시간)', '', cap.expires || '', 'datetime-local')}</div>
      ${check('cap.' + k + '.verified', '추가 비용 없이 자료를 읽고 초안을 낼 수 있으며, 남은 횟수를 직접 확인했습니다.', cap.verified)}
      <div class="cp-actions">${button('확인 내용 저장', 'capability', k)}
      ${current?.allowed ? button('허용 철회', 'disable', k) : ''}</div>`
      }`,
    );
  }
  function proposals(p) {
    return p.plan.steps.filter((s) => labels.includes(s.role));
  }
  function selectedSteps(p) {
    return proposals(p)
      .filter((s) => u.collaboration.includes(s.id))
      .map((s) => ({
        id: s.id,
        label: s.label,
        role: s.role,
        output: s.output,
        check: s.check,
        needs: s.needs.filter((id) => u.collaboration.includes(id)),
        fields: u.scope[s.id] || [],
      }));
  }
  // side: 제목 줄 오른쪽에 둘 것(없으면 지금 상태)
  function stepDescription(p, s, side = s.status ? statuses(s.status) : '') {
    return `<div class="cp-line"><h3>${avatar(s.role)}<span>${names[s.role]} · ${h(s.label)}</span></h3>
      ${side}</div>
      <p>${h(s.output)}. ${h(s.check)}</p>
      ${
        s.needs?.length
          ? `<small>먼저 끝나야 하는 일 · ${h(
              s.needs
                .map(
                  (k) =>
                    p.steps.find((a) => a.id === k)?.label ||
                    p.plan.steps.find((a) => a.id === k)?.label ||
                    k,
                )
                .join(', '),
            )}</small>`
          : ''
      }`;
  }
  function selector(p, s, i) {
    const blocked = ability(p, s.role),
      checked = u.collaboration.includes(s.id);
    return `<div class="cp-step">${stepDescription(p, s, check('choose.' + i, blocked ? '이 일 맡기기 (' + blocked + ')' : '이 일 맡기기', checked, !!blocked, names[s.role] + ' · ' + s.label))}
      ${
        checked
          ? `<fieldset><legend>${names[s.role]}에게 보여 줄 항목</legend>
        <div class="cp-actions">${s.fields.map((k, n) => check(`scope.${i}.${n}`, labelsByKey[k] || k, u.scope[s.id]?.includes(k))).join('')}</div>
        ${fold('scope-' + s.id, '보여 줄 내용 미리보기', u.scope[s.id]?.length ? values(p.input, u.scope[s.id]) : '<p>아직 고른 항목이 없습니다.</p>')}</fieldset>`
          : ''
      }</div>`;
  }
  function stepReview(p, s, i) {
    const next = p.steps.filter((a) => a.needs.includes(s.id));
    const response = u.answers[i] || {};
    const redo = (heading) =>
      fold(
        'redo-' + s.id,
        heading,
        `${area(`answer.${i}.reason`, '비서에게 전할 사유', response.reason || '', 1000)}
          ${button('반려하고 수정 요청', 'return', i)}`,
        !!response.reason,
      );
    return `<section class="cp-step">${stepDescription(p, s)}
      ${s.reason ? note(s.reason, 'warn') : ''}
      ${s.status === 'retry' && s.retry_at ? note(`${dateLabel(s.retry_at)} 이후에 그 비서가 다시 확인하면 이어집니다.`) : ''}
      ${s.status === 'hold' ? note('다시 맡기거나 직접 만들기로 바꾸세요.', 'warn') : ''}
      ${s.result ? `<div class="cp-paper" id="cp-result-${i}">${h(s.result)}</div>` : ''}
      ${
        s.status === 'submitted' && s.result
          ? `
        ${s.role === 'muse' ? fold('against-' + s.id, '지금 안내문과 견주기', diffNotice(p.input.notice, s.result)) : ''}
        ${
          next.length
            ? `<h3>다음 비서에게 보여 줄 부분</h3><div class="cp-actions">
          ${next.map((a, n) => check(`answer.${i}.to.${n}`, names[a.role] + ' · ' + a.label, response.receivers?.includes(a.id))).join('')}</div>
          ${area(`answer.${i}.share`, '보여 줄 발췌문', response.share || '', 4000, 3, '보여 줄 때만, 위 초안에서 이어진 부분을 그대로 붙여 넣으세요.')}
          ${button('초안 전체 넣기', 'excerpt', i, 'flat', 'copy', s.result.length > 4000)}`
            : ''
        }
        <div class="cp-actions">${button('초안 채택', 'accept', i, 'primary', 'check')}</div>
        ${redo('수정 요청')}`
          : ''
      }
      ${s.status === 'done' && !p.applied ? redo('채택 철회와 수정 요청') : ''}
      ${
        s.status === 'done' && s.result
          ? `<div class="cp-actions">
        ${s.approval?.at ? tag(dateLabel(s.approval.at) + ' 채택', 'ok') : ''}
        ${action('채택 원문 복사', 'copy', 'copy', 'light', `data-target="cp-result-${i}"`)}
        ${s.role === 'muse' && completeSteps(p) ? button('안내 문안에 넣기', 'insert', i) : ''}</div>`
          : ''
      }
    </section>`;
  }
  const stepState = (s) => ({ ...s, state: s.status === 'done' ? 'done' : s.status === 'waiting' ? '' : 'now' });
  function assign(p) {
    const plan = p.plan,
      any = p.steps.length > 0,
      blocked = !!plan.conflicts?.length,
      wanted = proposals(p),
      roles = [...new Set(wanted.map((s) => s.role))],
      rest = labels.filter((k) => !roles.includes(k));
    const choose = `${wanted.length ? planLine(wanted, '맡길 순서') : ''}
      ${blocked ? note(plan.conflicts.join(' '), 'warn') : ''}
      ${group(
        '비서별 사용 확인',
        roles.map((k) => capability(p, k)).join('') +
          (rest.length ? fold('cap-rest', `이번 제안에 없는 비서 <small>${rest.length}명</small>`, rest.map((k) => capability(p, k)).join('')) : ''),
        '그 비서의 앱에서 무료로 쓸 수 있는 횟수를 보고 적어 두세요. 이음이 앱을 실행하거나 돈이 드는 요청을 하지는 않습니다.',
      )}
      ${group(
        '맡길 일 고르기',
        `${
          wanted.map((s, i) => selector(p, s, i)).join('') ||
          '<p>지금은 제안할 비서가 없습니다. 직접 만들 수 있습니다.</p>'
        }
        <div class="cp-actions">${button('맡길 일과 보여 줄 항목 확인', 'assign', '', 'primary', 'check', blocked || !u.collaboration.length)}${u.collaboration.length ? '' : '<small>맡길 일을 하나 이상 고르면 누를 수 있습니다.</small>'}</div>`,
        '고른 일과 고른 항목만 그 비서에게 보입니다. 고르지 않은 일은 직접 하면 됩니다.',
      )}
      ${plan.reasons?.length ? fold('reasons', '이렇게 제안한 까닭', bullets(plan.reasons)) : ''}`;
    return `${debateSource(u.d) ? note('토론에서 가져온 항목에 개인정보나 내부 의견이 남아 있는지 먼저 확인하세요. 고른 항목은 비서에게 보입니다.', 'warn') : ''}
      ${
        any
          ? group(
              '맡긴 일',
              planLine(p.steps.map(stepState), '맡긴 순서') +
                p.steps.map((s, i) => stepReview(p, s, i)).join('') +
                `<div class="cp-actions">${acceptedButton(p)}${completeSteps(p) ? button('자료에 반영하기', 'page', 'edit') : ''}
        ${button('직접 제작으로 전환', 'direct')}</div>`,
              '초안을 모두 채택하면 그대로 파일로 만들거나, 자료 입력에서 직접 다듬을 수 있습니다.',
              button('상태 확인', 'refresh', '', 'light', 'refresh'),
            ) + fold('reassign', '다시 맡기기', choose, p.steps.some((s) => s.status === 'hold'))
          : `<div class="band is-todo cp-skip"><span><b>혼자 만들 때는 건너뛰어도 됩니다.</b> 비서에게 맡기고 싶을 때만 아래에서 고르세요.</span>${button('직접 제작 계속', 'page', 'proof')}</div>
      ${choose}`
      }`;
  }
  function list() {
    const { query, status } = u.listFilter;
    const filtering = query || status;
    const filters = `<div class="cp-list-filters">
      <label class="cp-field">제목 또는 제작 번호<input id="cp-list-query" type="search" maxlength="100" autocomplete="off" placeholder="예: 시민 교육 또는 #12" value="${h(query)}"></label>
      <label class="cp-field">제작 상태<select id="cp-list-status">
        <option value="">전체 상태</option>
        ${['draft', 'review', 'approved', 'final']
          .map((s) => `<option value="${s}"${status === s ? ' selected' : ''}>${statusName[s]}</option>`)
          .join('')}
      </select></label>
      <div class="cp-actions">${button('검색', 'list', 'search', 'light', 'search')}${button('초기화', 'list', 'clear', 'flat')}</div>
    </div>`;
    const projects = u.projects.length
      ? `<ul class="rows">${u.projects
          .map(
            (p) => `<li class="cp-project"><div><b>${h(p.title || '제목 미정')}</b><small>#${Number(p.id)} · 버전 ${Number(p.version)} · ${h(dateLabel(p.updated))}</small></div>
      ${statuses(p.status)}${button('열기', 'open', p.id)}</li>`,
          )
          .join('')}</ul>`
      : note(filtering ? '조건에 맞는 제작 건이 없습니다. 검색어 또는 상태를 바꿔 보세요.' : '저장한 제작 요청이 없습니다.');
    return `<section class="cp-sec">${filters}${projects}<div class="cp-list-foot"><span role="status">${amount(u.projects.length)}건 표시${u.listNext ? '' : ' · 목록 끝'}</span>
      <div class="cp-actions">${button('새로고침', 'list', '', 'flat', 'refresh')}${u.listNext ? button('더 보기', 'list', 'more') : ''}</div></div>
      <p class="cp-foot"><span>최근에 고친 순서입니다. 제작 번호는 업무 번호와 다릅니다.</span></p></section>`;
  }
  function rolePage() {
    if (readOnlyMuse())
      return pageHead(names[role] + ' · 문서 제작') + note('읽기 전용 연결입니다. 관리자에게 새 연결을 요청하세요.');
    const t = u.task;
    const writable = !readOnlyMuse() && t?.status === 'ready';
    const tasks = (u.tasks || [])
      .map(
        (s, i) => `<li class="cp-project"><div><b>${h(s.label)}</b><small>#${Number(s.id)} · 맡긴 횟수 ${Number(s.generation)}</small></div>
      ${statuses(s.status)}${button('맡은 내용 보기', 'task', i)}</li>`,
      )
      .join('');
    return `${pageHead(
      names[role] + ' · 문서 제작',
      '관리자가 보여 준 항목을 읽고 비공개 초안을 냅니다.',
      button('맡은 일 확인', 'tasks', '', 'primary', 'refresh'),
    )}
      ${group('내가 맡은 일', tasks ? `<ul class="rows">${tasks}</ul>` : note(u.tasks ? '지금은 맡은 일이 없습니다.' : '‘맡은 일 확인’을 누르면 맡은 일이 여기에 나옵니다.'))}
      ${
        t
          ? group(
              t.label,
              `<p>${statuses(t.status)} <small>제작 #${Number(t.id)} · 맡긴 횟수 ${Number(t.generation)}</small></p><p>${h(t.output)} ${h(t.check)}</p>${t.reason ? note(t.reason, 'warn') : ''}
          ${values(t.fields || {})}${
            t.handoffs?.length
              ? '<h3>앞 비서가 넘겨준 자료</h3>' + t.handoffs.map((text) => `<div class="cp-paper">${h(text)}</div>`).join('')
              : ''
          }
          ${
            writable
              ? `${area('response', '관리자에게 보낼 비공개 초안', u.response || '', 20000, 8, '받은 사실과 내 제안을 나누어 적으세요.')}
            <p>다른 비서에게는 관리자가 승인해 뽑은 부분만 전달됩니다.</p>
            <div class="cp-actions">${button('초안 제출', 'submit', '', 'primary', 'send')}</div>
            ${fold(
              'stuck',
              '일할 수 없을 때',
              `${choices('issue', '멈춘 까닭', { temporary: '일시 오류', auth: '인증 문제', quota: '사용 한도 소진' }, u.issue || 'temporary')}
              ${button('문제 보고', 'issue')}`,
            )}`
              : ''
          }
          ${t.status === 'retry' ? note(`${dateLabel(t.retry_at)} 이후 다시 확인하세요.`) + button('재시도 확인', 'next') : ''}
          ${t.status === 'hold' ? note('보류 상태입니다. 관리자에게 맡긴 일을 바꿔 달라고 요청하세요.') : ''}`,
            )
          : ''
      }`;
  }
  // 제목 옆 한마디: 저장했는지. 아무것도 적지 않은 새 문서에는 붙이지 않는다.
  function saveStatus() {
    return u.dirty
      ? tag('저장 전', 'wait') + ' <small>창을 닫으면 사라집니다</small>'
      : u.p
        ? statuses(u.p.status)
        : '';
  }
  function nextAction() {
    const { p, dirty } = u;
    return button(p && !dirty ? '문안과 파일 승인으로' : saveLabel(p), 'save', '', 'primary');
  }
  // 가끔 쓰는 네 가지는 ‘불러오기’ 하나로 묶는다.
  function loadMenu(p, locked, tab) {
    const item = (name, help, op) =>
      action(`<b>${name}</b><small>${help}</small>`, 'compose-op', null, 'flat', `data-value="${op}" data-id=""`);
    return `<details class="cp-load"><summary>${icon('folder')}불러오기</summary><div class="cp-load-list">
      ${!p && tab === 'edit' ? item('예시 채우기', '어떤 문서가 나오는지 먼저 보기', 'sample') : ''}
      ${!DEMO && !locked && tab === 'edit' ? item('토론에서 가져오기', '끝난 토론에서 필요한 부분만', 'from-debate') : ''}
      ${item('저장한 제작', '전에 만든 문서 열기', 'list')}
      ${item('새로 작성', '빈 문서로 다시 시작', 'new')}
    </div></details>`;
  }
  const closeMenu = (focus) => {
    const menu = $('.cp-load');
    if (menu?.open !== true) return;
    menu.open = false;
    if (focus) menu.querySelector?.('summary')?.focus();
  };
  document.addEventListener('pointerdown', (event) => {
    if (!event.target?.closest?.('.cp-load')) closeMenu();
  });
  // 단계 줄: 넓으면 한 줄로 이어 보이고, 좁으면 ‘1/5 자료 입력’으로 줄었다가 누르면 펼쳐진다.
  function stepNav(p, locked, tab) {
    const keys = Object.keys(screens),
      at = keys.indexOf(tab);
    const finished = {
      edit: !!p,
      assign: !!p?.steps.length && completeSteps(p),
      proof: !!p && approved(p),
      finish: locked,
    };
    const items = keys
      .map((key, i) => {
        if (locked && !['finish', 'proof', 'history'].includes(key)) return '';
        const now = key === tab,
          done = finished[key];
        return `<li${now ? ' class="now"' : done ? ' class="done"' : ''}>${action(
          `<i>${done && !now ? icon('check') : i + 1}</i><span>${screens[key]}</span>${done ? '<span class="cp-sr"> 끝남</span>' : ''}`,
          'compose-op',
          null,
          'cp-go',
          `data-value="page" data-id="${key}"${now ? ' aria-current="step"' : ''}`,
        )}</li>`;
      })
      .join('');
    const next = screens[keys[at + 1]];
    return `<nav class="cp-steps" aria-label="문서 제작 단계"><ol>${items}</ol>
      <details><summary><b>${at + 1}/${keys.length}</b> ${screens[tab]}${next ? `<small>다음 · ${next}</small>` : ''}</summary><ol>${items}</ol></details></nav>`;
  }
  function ownerPage() {
    const p = u.p,
      locked = p?.status === 'final';
    const tab = u.page;
    if (tab === 'list')
      return (
        pageHead(
          '저장한 제작',
          '전에 만든 문서를 열어 이어서 씁니다.',
          button('작성으로 돌아가기', 'back') + button('새로 작성', 'new', '', 'primary', 'plus'),
        ) + list()
      );
    const views = { edit, assign, proof, finish, history: historyView };
    return (
      pageHead(
        '문서 제작',
        p
          ? `#${Number(p.id)} · ${h(p.title || '제목 미정')} · 버전 ${Number(p.version)}`
          : '한 번 적으면 고른 문서가 모두 만들어집니다.',
        loadMenu(p, locked, tab) + (tab === 'edit' ? `<span id="cp-next">${nextAction()}</span>` : ''),
        `<div id="cp-saved">${saveStatus()}</div>`,
      ) +
      stepNav(p, locked, tab) +
      views[tab](p)
    );
  }
  function page() {
    if (u?.role !== role) start();
    rememberFolds();
    releasePoster('thumbnail');
    const pause = writeBlock('save') ||
      (u.page !== 'list' && u.page !== 'edit' && u.p?.status !== 'final' && writeBlock('render'));
    return `<div id="composer" class="cp">
      <div class="error" role="alert" tabindex="-1"></div>
      <div id="cp-busy" role="status" aria-live="polite"></div>
      ${pause ? note(pause, 'warn') : ''}
      <div id="cp-surface">${isOwner() ? ownerPage() : rolePage()}</div></div>`;
  }
  function paint(top = false) {
    if (mode !== 'compose' || !role) return;
    render();
    if (top) window.scrollTo(0, 0);
  }
  function visit(key) {
    u.page = key;
    paint(true);
  }
  function markEdit() {
    releasePoster();
    u.dirty = true;
    u.previews = [];
    u.inspected = [];
    const c = details(u.d);
    const set = (sel, html) => {
      const el = $(sel);
      if (el) el.innerHTML = html;
    };
    u.d.items.forEach((v, i) => set('#cp-match-' + i, quantityAction(v, i)));
    set('#cp-totals', totals(c));
    set('#cp-validation', validation(c, true));
    set('#cp-compat', verificationNote(u.d.formats, true));
    set('#cp-plan', localPlan());
    set('#cp-saved', saveStatus());
    set('#cp-next', nextAction());
    set('#cp-sure', sureCount());
    set('#cp-origin', originNote());
    set('#cp-local', '');
  }
  function input(target) {
    const key = target.dataset?.cp;
    if (!key || !u || u.busy) return;
    const [type, k, n, j] = key.split('.');
    const val = target.value,
      on = target.checked;
    if (type === 'd') {
      u.d[k] = ['capacity', 'budget'].includes(k) ? (val === '' ? null : Number(val)) : val;
      if (facts.includes(k)) {
        u.d.confirmed[k] = false;
        const confirmed = $(`[data-cp="confirmed.${k}"]`);
        if (confirmed) confirmed.checked = false;
        if (k !== 'title' || !debateSource(u.d)) u.d.sources[k] = '직접 입력';
        const field = $(`[data-cp="sources.${k}"]`);
        if (field) field.value = u.d.sources[k];
      }
    } else if (type === 'sources') {
      u.d.sources[k] = val;
      u.d.confirmed[k] = false;
      const box = $(`[data-cp="confirmed.${k}"]`);
      if (box) box.checked = false;
    } else if (type === 'confirmed') {
      if (on && ((!u.d[k] && !(k === 'budget' && u.d.budget === 0)) || !u.d.sources[k]?.trim())) {
        target.checked = false;
        return toast('값과 출처를 먼저 입력하세요.');
      }
      u.d.confirmed[k] = on;
    } else if (type === 'items') {
      const item = u.d.items[k];
      if (n === 'quantity' && u.quantityUndo?.row === item) u.quantityUndo = null;
      item[n] = ['quantity', 'price'].includes(n) ? (val === '' ? null : Number(val)) : val;
      const sum = $('#cp-sum-' + k);
      if (sum) sum.textContent = money(item.quantity * item.price);
    } else if (type === 'formats') {
      if (on && !available(k)) {
        target.checked = false;
        return toast('이 형식은 현재 만들 수 없습니다. 선택은 변경되지 않았습니다.');
      }
      u.d.formats = selected(u.d.formats, k, on);
      if (!on && !available(k)) target.disabled = true;
    } else if (['requestedRoles', 'excludedRoles'].includes(type)) {
      u.d[type] = selected(u.d[type], k, on);
    } else if (type === 'choose') {
      const s = proposals(u.p)[k];
      if (ability(u.p, s.role)) return;
      u.collaboration = selected(u.collaboration, s.id, on);
      u.scope[s.id] = [];
      return paint();
    } else if (type === 'scope') {
      const s = proposals(u.p)[k];
      u.scope[s.id] = selected(u.scope[s.id], s.fields[n], on);
      return paint();
    } else if (type === 'cap') {
      const c = (u.qualifications[k] ??= {});
      if (n !== 'verified') {
        c.verified = false;
        const box = $(`[data-cp="cap.${k}.verified"]`);
        if (box) box.checked = false;
      }
      c[n] = n === 'verified' ? on : val;
      return;
    } else if (type === 'answer') {
      const a = (u.answers[k] ??= {});
      if (n === 'to') {
        const next = u.p.steps.filter((s) => s.needs.includes(u.p.steps[k].id));
        a.receivers = selected(a.receivers || [], next[j].id, on);
      } else a[n] = val;
      return;
    } else if (type === 'inspected') {
      u.inspected = selected(u.inspected, u.p.artifacts[k].sha256, on);
      const count = $('#cp-count');
      if (count) count.textContent = `${u.inspected.length} / ${u.p.artifacts.length}개 확인`;
      return;
    } else {
      if (['issue', 'response', 'report', 'reason', 'job'].includes(type)) u[type] = val;
      return;
    }
    markEdit();
  }
  function prompt(title, description, label, run, selectJob = false) {
    u.pending = run;
    u.selectJob = selectJob;
    dialog(
      h(title),
      `<div class="cp cp-confirm">${description}
      <div class="cp-actions">${action('취소', 'close', null, 'light')}${button(label, 'confirm', '', 'primary')}</div></div>`,
    );
  }
  function replace(run) {
    if (hasDraft(u))
      return prompt(
        '작성 중인 내용이 있습니다',
        note('계속하면 이 창에서 저장하지 않은 변경 사항을 버립니다.', 'warn'),
        '버리고 계속',
        run,
      );
    return run();
  }
  function loadProject(p, tab, message) {
    start();
    u.p = p;
    // A refresh may have changed availability since the board was opened.
    // Keep the latest flags when starting a new draft or copying a final set.
    for (const key of ['extensions', 'compose_writable'])
      if (typeof p[key] === 'boolean' && state) state[key] = p[key];
    u.d = copy(p.input);

    u.scope = {};
    const chosen =
      p.status === 'final'
        ? 'finish'
        : p.status === 'approved'
          ? 'finish'
          : p.status === 'review'
            ? 'proof'
            : p.steps.length
              ? 'assign'
              : 'edit';
    visit(tab || chosen);
    if (message) toast(message);
  }
  async function read(path, args) {
    const session = u;
    const result = await api(path, args);
    if (!result || session !== u || role !== u?.role) return null;
    return result;
  }
  async function change(path, args) {
    const payload = { ...(u.p && { id: u.p.id, version: u.p.version }), ...args };
    const operation = path + JSON.stringify(payload);
    if (u.request?.operation !== operation) u.request = { operation, id: crypto.randomUUID() };
    return read(path, { ...payload, request_id: u.request.id });
  }
  async function mutate(path, args, tab, message) {
    let p;
    try {
      p = await change(path, args);
    } catch (e) {
      if (path !== 'render') throw e;
      // A hosting error may arrive as HTML or after the write has succeeded.
      // Do not retry, silently replace a format or submit a local preview.
      const reason =
        e.name === 'SyntaxError' || e.name === 'TypeError'
          ? '서버의 제작 결과를 확인하지 못했습니다.'
          : e.message;
      throw Error(
        reason +
          ' 다시 요청하기 전에 저장한 제작 건의 상태를 확인하세요. 자료 입력 → 이 기기에서 미리보기로 원래 입력의 수동 검토용 초안을 만들 수 있습니다. 초안은 확정에 사용할 수 없습니다.',
      );
    }
    if (p) loadProject(p, tab, message);
  }
  async function open(id, tab) {
    const p = await read('projects', { op: 'get', id: Number(id) });
    if (p) loadProject(p, p.status === 'final' ? 'finish' : tab);
  }
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') return closeMenu(true);
    if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
    if (event.target?.id !== 'cp-list-query' || u?.page !== 'list' || mode !== 'compose') return;
    event.preventDefault();
    return click({ dataset: { value: 'list', id: 'search' } });
  });
  async function listProjects(action) {
    const active = u.page === 'list' && action !== 'clear';
    const query = active ? ($('#cp-list-query')?.value ?? u.listFilter.query).trim() : '';
    const status = active ? ($('#cp-list-status')?.value ?? u.listFilter.status) : '';
    const more = active && action === 'more' && u.listNext &&
      query === u.listFilter.query && status === u.listFilter.status;
    const busy = $('#cp-busy');
    if (busy) busy.textContent = '저장한 제작 목록을 불러오는 중입니다…';
    const reply = await read('projects', {
      op: 'list', query, status, limit: 40, ...(more ? { before: u.listNext } : {}),
    });
    if (!reply) return;
    u.listFilter = { query, status };
    u.listNext = reply.next;
    u.projects = more ? u.projects.concat(reply.projects) : reply.projects;
    if (more) {
      paint();
      if (reply.projects.length)
        $(`#composer [data-value="open"][data-id="${Number(reply.projects[0].id)}"]`)?.focus({ preventScroll: true });
      return;
    }
    if (u.page !== 'list') u.from = u.page;
    visit('list');
  }
  async function readTasks() {
    const reply = await read('step', { action: 'list' });
    if (reply) {
      u.task = null;
      u.response = '';
      u.tasks = reply.steps;
      paint(true);
    }
  }
  async function submitStep(op) {
    const s = u.task;
    const args = { action: op, id: s.id, version: s.version, step_id: s.step_id, generation: s.generation };
    if (op === 'issue') args.code = u.issue || 'temporary';
    if (op === 'submit') args.text = u.response.trim();
    const reply = await change('step', args);
    if (!reply?.ok) return;
    u.task = null;
    u.response = '';
    u.tasks = null;
    paint();
    toast(
      op === 'submit'
        ? '관리자 검토를 기다리는 비공개 초안을 제출했습니다.'
        : op === 'issue'
          ? '문제를 보고했습니다.'
          : '재시도할 수 있는지 확인했습니다.',
    );
    await readTasks();
  }
  async function artifactBytes(a, local) {
    const session = u;
    let bytes = a.data;
    if (!local) {
      const response = await fetch('/api/artifact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...workspaceHeaders() },
        body: JSON.stringify({ id: u.p.id, artifact_id: a.artifact_id }),
        cache: 'no-store',
      });
      if (!response.ok) {
        if (response.status === 401) return requireLogin();
        const err = await response.json().catch(() => ({}));
        throw Error(err.error || '파일을 불러오지 못했습니다. 현재 버전과 권한을 확인하세요.');
      }
      bytes = new Uint8Array(await response.arrayBuffer());
    }
    if (
      bytes.length !== a.size ||
      !bytes.length ||
      bytes.length > 8 * 1024 * 1024 ||
      !Object.hasOwn(formatNames, a.format) ||
      !a.name.toLowerCase().endsWith('.' + a.format)
    )
      throw Error('파일 이름과 크기를 확인하지 못했습니다.');
    validateFileName(a.name);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (hash !== a.sha256) throw Error('파일의 검증 값이 일치하지 않습니다. 새로고침한 뒤 다시 받아 주세요.');
    if (u !== session || mode !== 'compose') return null;
    return bytes;
  }
  // Never render arbitrary attachment types or externally supplied URLs as a poster.
  const posterURLs = new Map();
  function releasePoster(which) {
    for (const [key, url] of posterURLs) {
      if (which && key !== which) continue;
      URL.revokeObjectURL(url);
      posterURLs.delete(key);
    }
  }
  function posterURL(bytes, key) {
    if (
      !bytes ||
      bytes.length < 33 ||
      ![137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82].every((b, i) => bytes[i] === b)
    )
      throw Error('PNG 포스터의 파일 형식을 확인하지 못했습니다.');
    releasePoster(key);
    const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
    posterURLs.set(key, url);
    return h(url);
  }
  function posterThumbnail(files) {
    const index = files.findIndex((a) => a.format === 'png');
    if (index < 0 || typeof globalThis.URL?.createObjectURL !== 'function') return '';
    const src = posterURL(files[index].data, 'thumbnail');
    return `<button type="button" class="cp-thumb" data-action="compose-op" data-value="poster-local" data-id="${index}">
      <img alt="안내 포스터 초안" src="${src}"><span>포스터 크게 보기</span></button>`;
  }
  async function showPoster(a, local, index) {
    if (a?.format !== 'png') throw Error('PNG 포스터를 선택하세요.');
    const bytes = await artifactBytes(a, local);
    if (!bytes) return;
    const src = posterURL(bytes, 'large');
    dialog(
      '안내 포스터 미리보기',
      `<div class="cp cp-preview">
      <div class="cp-line"><b>${h(a.name)}</b>
        ${button('PNG 다운로드', local ? 'download-local' : 'download', index, 'light', 'download')}</div>
      <p>${local ? '미승인 기기 초안' : '버전 ' + Number(a.version)} · 이미지를 누르면 원본 크기와 화면 맞춤이 전환됩니다.</p>
      <div class="cp-image-frame"><button type="button" data-action="compose-op" data-value="zoom"
          aria-label="포스터 원본 크기로 보기" aria-pressed="false"><img alt="${h(a.name)} 포스터" src="${src}"></button></div>
    </div>`,
    );
  }
  modal.addEventListener('close', () => {
    if (!modal.open) releasePoster('large');
  });
  window.addEventListener('pagehide', () => releasePoster());
  window.addEventListener(
    'load',
    (event) => {
      if (event.target?.src && event.target.src === posterURLs.get('thumbnail')) releasePoster('thumbnail');
    },
    true,
  );
  async function download(a, local) {
    const bytes = await artifactBytes(a, local);
    if (!bytes) return;
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
    const el = document.createElement('a');
    el.href = url;
    el.download = (local ? '미승인_초안_' : '') + a.name;
    document.body.append(el);
    el.click();
    el.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  function requestCopy(p, a) {
    if (p.status !== 'final' || !approved(p) || !formats.includes(a.format))
      throw Error('확정한 원본 파일만 복사할 수 있습니다.');
    const jobs = state.jobs.filter((j) => !j.final);
    if (!jobs.length) throw Error('최종 보고 전인 업무가 없습니다. 업무함에서 업무를 등록하세요.');
    u.job = '';
    const options = Object.fromEntries(jobs.map((j) => ['job-' + j.id, `#${j.id} · ${j.title}`]));
    prompt(
      '자료실에 복사',
      `<div class="cp-paper">${h(a.name)} · 버전 ${Number(a.version)}</div>
       ${choices('job', '복사할 업무', { '': '대상 업무를 선택하세요', ...options }, '')}
       ${note('사본은 별도로 보관하며 처음에는 관리자만 볼 수 있습니다. 피클에게 공유하려면 공동 자료실에서 ‘공유 변경’을 선택하세요.')}`,
      '관리자 전용으로 복사',
      async () => {
        const job = jobs.find((j) => 'job-' + j.id === u.job);
        if (!job) throw Error('복사할 업무를 선택하세요.');
        const result = await change('projectcopy', {
          digest: p.digest,
          job_id: job.id,
          artifact_id: a.artifact_id,
          sha256: a.sha256,
          consent: true,
        });
        if (!result?.file) return;
        u.request = null;
        u.copied = `업무 #${job.id}의 공동 자료실에 파일 #${result.file.file_id}로 복사했습니다. 공유 대상은 해당 자료실에서 변경하세요.`;
        paint(true);
      },
      true,
    );
  }
  function requestAssignment(p, direct) {
    const steps = direct ? [] : selectedSteps(p);
    if (!direct && (!steps.length || p.plan.conflicts.length))
      throw Error('맡길 일과 제외 조건을 확인하세요.');
    for (const s of steps) {
      if (ability(p, s.role)) throw Error(names[s.role] + '의 연결과 사용 범위를 다시 확인하세요.');
      if (steps.filter((a) => a.role === s.role).length > p.capabilities[s.role].remaining)
        throw Error(
          names[s.role] +
            '의 남은 횟수보다 선택한 작업이 많습니다. 일부만 선택하거나 사용 가능 횟수를 확인하세요.',
        );
      if (!s.fields.length) throw Error(s.label + ' 단계에서 공유할 항목을 선택하세요.');
    }
    const detail = steps
      .map(
        (s) => `<section class="cp-step">${stepDescription(p, s)}
      ${values(p.input, s.fields)}</section>`,
      )
      .join('');
    prompt(
      direct ? '직접 제작으로 전환' : '일 맡기기와 자료 공유',
      (direct
        ? note('이 문서에서 비서에게 맡긴 일을 모두 거둡니다.')
        : note(
            '고른 비서가 아래 내용만 볼 수 있습니다. 그 비서가 앱에서 일을 확인해야 협업이 시작됩니다.',
          )) +
        detail +
        (p.steps.length
          ? note(
              '바뀐 일과 그다음 일은 다시 검토해야 합니다. 이미 전달한 사본은 거둘 수 없습니다.',
              'warn',
            )
          : ''),
      direct ? '맡긴 일 거두기' : '공유에 동의하고 맡기기',
      () =>
        mutate(
          'assign',
          { steps, consent: true },
          direct ? 'proof' : 'assign',
          direct ? '직접 제작으로 전환했습니다.' : '맡긴 일과 보여 줄 항목을 저장했습니다.',
        ),
    );
  }
  function capabilityRequest(k, disable) {
    const data = u.qualifications[k] || {};
    const expires = new Date(data.expires);
    const remaining = Number(data.remaining);
    if (
      !disable &&
      (!data.verified || !(+expires > Date.now()) || !Number.isSafeInteger(remaining) || remaining < 1)
    )
      throw Error('확인한 잔여 횟수와 유효기간을 입력하고 확인란을 선택하세요.');
    const capability = disable
      ? { allowed: false }
      : {
          allowed: true,
          cost: 'free',
          remaining,
          expires: expires.toISOString(),
          method: '사용자 확인',
          read: true,
          submit: true,
          files: false,
          schedule: false,
        };
    const send = () =>
      mutate(
        'capability',
        { role: k, capability },
        'assign',
        names[k] + (disable ? ' 사용 허용을 철회했습니다.' : ' 사용 확인 내용을 저장했습니다.'),
      );
    if (disable)
      return prompt(
        '사용 허용 철회',
        note(
          names[k] + ' 비서는 이 문서의 자료를 보거나 초안을 낼 수 없게 됩니다. 이미 전달한 사본은 거둘 수 없습니다.',
        ),
        '허용 철회',
        send,
      );
    return send();
  }
  function answerRequest(p, i, action) {
    const s = p.steps[i],
      answer = u.answers[i] || {};
    const args = { action, step_id: s.id, generation: s.generation };
    let extra;
    if (action === 'accept') {
      const receivers = answer.receivers || [],
        share = answer.share || '';
      if (receivers.length ? !share.trim() || !s.result.includes(share) : share)
        throw Error(
          '수신 작업과 초안의 연속된 발췌문을 함께 선택하세요. 공유하지 않으려면 둘 다 비워 주세요.',
        );
      Object.assign(args, { share, receivers, text: s.result });
      extra =
        `<h3>채택할 원문</h3><div class="cp-paper">${h(s.result)}</div>` +
        (receivers.length
          ? `<h3>공유 대상</h3>${bullets(p.steps.filter((a) => receivers.includes(a.id)).map((a) => names[a.role] + ' · ' + a.label))}
          <h3>보여 줄 부분</h3><div class="cp-paper">${h(share)}</div>`
          : note('다음 비서에게는 보여 주지 않습니다.'));
    } else {
      if (!answer.reason?.trim()) throw Error('수정 요청 사유를 작성하세요.');
      args.reason = answer.reason.trim();
      extra =
        note('이 작업과 후속 작업의 채택과 승인을 다시 받아야 합니다.', 'warn') +
        `<div class="cp-paper">${h(args.reason)}</div>`;
    }
    prompt(
      `${names[s.role]} · ${s.label}`,
      `<p>제작 #${p.id} · 맡긴 횟수 ${s.generation}</p>${extra}`,
      action === 'accept' ? '문안과 범위 승인' : '수정 요청',
      () =>
        mutate(
          'step',
          args,
          'assign',
          action === 'accept' ? '검토한 초안을 채택했습니다.' : '수정을 요청했습니다.',
        ),
    );
  }
  function save() {
    const p = u.p,
      input = copy(u.d);
    if (!u.dirty && p) return visit('proof');
    if (unsupported(input)) throw Error(unsupported(input));

    const keep = p?.steps.length && completeSteps(p);
    const submit = () =>
      mutate('projects', { op: keep ? 'apply' : 'save', input }, 'proof', '이음에 비공개로 저장했습니다.');
    if (!p) return submit();
    const warning = keep
      ? '모두 채택한 일은 그대로 둡니다. 바꾼 값은 비서에게 전달되지 않습니다.'
      : p.steps.length
        ? '맡긴 일과 채택한 내용은 처음으로 돌아갑니다.'
        : '';
    return prompt(
      '변경한 자료 저장',
      note(`${warning} 변경 전 검토 파일과 승인은 다시 사용할 수 없습니다.`.trim(), 'warn'),
      '새 버전 저장',
      submit,
    );
  }
  function approve(p, decision) {
    const title = { approve: '문안과 파일 승인', revoke: '승인 철회', reject: '검토본 반려' }[decision];
    if (decision === 'approve') {
      const issue = setIssue(p.input, p.artifacts);
      if (issue) throw Error(issue);
      if (
        u.dirty ||
        p.status !== 'review' ||
        !p.digest ||
        !completeSteps(p) ||
        details(renderedInput(p), true).errors.length
      )
        throw Error('변경한 내용을 저장하고 검토 파일을 다시 만드세요.');
    }
    if (decision === 'reject' && !u.reason?.trim()) throw Error('검토본을 반려할 사유를 입력하세요.');
    const args = { decision, digest: p.digest };
    if (decision !== 'approve' && u.reason?.trim()) args.reason = u.reason.trim();
    const review =
      decision === 'approve'
        ? verificationNote(p.input.formats) +
          sourceReview(p) +
          recipientSummary(p) +
          bullets(p.artifacts.map((a) => a.name + ' · 버전 ' + a.version)) +
          digest(p)
        : note(
            '최종 확정 전에 새로운 검토와 승인이 필요합니다. 이미 내려받은 사본은 회수되지 않습니다.',
            'warn',
          );
    return prompt(title, `<p>제작 #${p.id} · 입력 버전 ${p.input_version}</p>${review}`, title, () =>
      mutate('approve', args, decision === 'approve' ? 'finish' : 'proof', title + ' 처리를 마쳤습니다.'),
    );
  }
  function finalRequest(p) {
    if (
      u.dirty ||
      setIssue(p.input, p.artifacts) ||
      !approved(p) ||
      !p.artifacts.some((a) => a.format === 'zip') ||
      !p.artifacts.every((a) => u.inspected.includes(a.sha256))
    )
      throw Error('각 원본과 압축본을 검수하고 모든 확인란을 선택하세요.');
    const report = (u.report ?? reportDraft(p)).trim();
    if (!report) throw Error('검수 결과를 확정 보고에 작성하세요.');
    const args = { digest: p.digest, verified: p.artifacts.map((a) => a.sha256), report };
    return prompt(
      '제작 최종 확정',
      note('확정하면 이 버전의 파일과 보고를 수정할 수 없습니다. 외부 게시나 발송은 하지 않습니다.', 'warn') +
        bullets(p.artifacts.map((a) => a.name + ' · 버전 ' + a.version)) +
        `<div class="cp-paper">${h(args.report)}</div>`,
      '파일과 보고 확정',
      () => mutate('finalize-set', args, 'finish', '검수한 파일과 보고를 확정했습니다.'),
    );
  }
  async function ownerAction(op, k) {
    const p = u.p;
    if (
      p?.status === 'final' &&
      ![
        'new',
        'list',
        'open',
        'back',
        'download',
        'poster',
        'refresh',
        'clone',
        'page',
        'copy-file',
      ].includes(op)
    )
      throw Error('완료한 제작 건입니다. 새 제작으로 복사하세요.');
    switch (op) {
      case 'from-debate':
        if (!DEMO && !agentView && u.page === 'edit') return openDebateForCompose();
        return;
      case 'formats': {
        const chosen = k === 'all' ? formats : basicFormats;
        if (!chosen.every(available))
          throw Error('현재 만들 수 없는 형식이 포함되어 있습니다. 선택은 그대로 유지했습니다.');
        if (chosen.length === u.d.formats.length && chosen.every((f) => u.d.formats.includes(f))) return;
        u.d.formats = [...chosen];
        markEdit();
        return paint();
      }
      case 'new':
      case 'sample':
      case 'clone':
        if (op === 'clone' && p?.status !== 'final') throw Error('확정한 제작 건을 열고 복사하세요.');
        return replace(() => {
          start();
          if (op !== 'new') {
            u.d = op === 'sample' ? composeExample() : copy(renderedInput(p));
            u.dirty = true;
          }
          paint(true);
          if (op === 'clone') toast('확정본의 입력 자료를 새 초안에 복사했습니다. 아직 저장하지 않았습니다.');
        });
      case 'confirm-facts': {
        const usable = facts.filter(
          (key) =>
            String(u.d[key]).trim() &&
            (u.d[key] || (key === 'budget' && u.d.budget === 0)) &&
            u.d.sources[key]?.trim(),
        );
        if (!usable.length) throw Error('공통 정보와 출처를 입력하세요.');
        return prompt('공통 정보 확인', values(u.d, usable), '위 입력값 확정', () => {
          usable.forEach((key) => {
            u.d.confirmed[key] = true;
          });
          markEdit();
          paint();
        });
      }
      case 'tools':
        $('#composer .cp-rail')?.scrollIntoView?.({ block: 'start' });
        return;
      case 'use-capacity':
      case 'undo-capacity': {
        const index = Number(k), row = u.d.items[index];
        if (u.page !== 'edit' || !row) return;
        if (op === 'undo-capacity') {
          if (u.quantityUndo?.row !== row) return;
          row.quantity = u.quantityUndo.value;
          u.quantityUndo = null;
        } else {
          if (!Number.isSafeInteger(u.d.capacity) || u.d.capacity < 1 || u.d.capacity > 999999)
            throw Error('공통 정보에서 정원을 먼저 입력하세요.');
          if (row.quantity === u.d.capacity) return;
          u.quantityUndo = { row, value: row.quantity };
          row.quantity = u.d.capacity;
        }
        markEdit();
        paint();
        const field = $(`[data-cp="items.${index}.quantity"]`);
        field?.focus?.({ preventScroll: true });
        const c = checkCompose(u.d);
        return toast((index + 1) + '행 수량을 ' + (op === 'undo-capacity' ? '되돌렸습니다.' : '정원에 맞췄습니다.') +
          (c.excess ? ' 예산 ' + money(c.excess) + ' 초과' : ' 합계 ' + money(c.total)));
      }
      case 'edit-notice': {
        if (u.page !== 'edit') return;
        const field = $('[data-cp="d.notice"]');
        field?.focus?.({ preventScroll: true });
        field?.scrollIntoView?.({ block: 'center' });
        return;
      }
      case 'add':
      case 'remove':
        u.quantityUndo = null;
        if (op === 'remove') u.d.items.splice(Number(k), 1);
        else if (u.d.items.length < 30) u.d.items.push(row());
        markEdit();
        return paint();
      case 'preview': {
        const session = u,
          c = details(u.d);
        if (c.errors.length) {
          return prompt(
            '기기 초안 미리보기',
            validation(c) + noticeCompare(u.d, p?.input),
            '입력 계속',
            () => {},
          );
        }
        releasePoster();
        u.previews = [];
        const local = $('#cp-local');
        if (local) local.innerHTML = '';
        const generated = await composeBundle(copy(u.d), (p?.input_version || 0) + (u.dirty || !p ? 1 : 0));
        if (u !== session) return;
        const issue = setIssue(u.d, generated);
        if (issue) throw Error(issue);
        u.previews = generated.filter((a) => a.format !== 'zip');
        paint();
        $('#cp-local')?.scrollIntoView?.({ block: 'nearest' });
        return;
      }
      case 'poster-local':
        return showPoster(u.previews[k], true, k);
      case 'poster':
        return showPoster(p.artifacts[k], false, k);
      case 'download-local':
        return download(u.previews[k], true);
      case 'download':
        return download(p.artifacts[k], false);
      case 'copy-file':
        return requestCopy(p, p.artifacts[k]);
      case 'list':
        return listProjects(k);
      case 'open':
        return replace(() => open(k));
      case 'back':
        return visit(u.from || 'edit');
      case 'save':
        return save();
      case 'page':
        if (!Object.hasOwn(screens, k)) return;
        if (k !== 'edit' && (!p || u.dirty))
          throw Error(
            '이음에 초안을 먼저 저장해 주세요. 저장 전 검토는 ‘이 기기에서 미리보기’를 이용하세요.',
          );
        if (p?.status === 'final' && ['edit', 'assign'].includes(k)) return;
        return visit(k);
      case 'refresh':
        if (u.page === 'list') return listProjects();
        if (!p) return toast('이 기기에서 작성 중인 초안입니다.');
        return replace(() => open(p.id, u.page));
      case 'render-accepted':
        return renderAccepted(p);
      case 'render':
        if (unsupported(p.input)) throw Error(unsupported(p.input));
        if (details(p.input).errors.length || !completeSteps(p))
          throw Error('자료와 담당 작업을 먼저 확인하세요.');
        return mutate('render', {}, 'proof', '검토 파일을 만들었습니다. 원문과 대조하세요.');
      case 'approve':
      case 'revoke':
      case 'reject':
        return approve(p, op);
      case 'finalize':
        return finalRequest(p);
      case 'disable':
      case 'capability':
        return capabilityRequest(k, op === 'disable');
      case 'direct':
      case 'assign':
        return requestAssignment(p, op === 'direct');
      case 'accept':
      case 'return':
        return answerRequest(p, k, op);
      case 'excerpt': {
        const answer = (u.answers[k] ??= {});
        answer.share = p.steps[k].result;
        return paint();
      }
      case 'insert':
        if (p.steps[k].status !== 'done' || p.steps[k].result.length > 800)
          throw Error('채택 원문을 복사해 800자 이내로 다듬어 주세요.');
        return prompt('안내 문안 바꾸기', diffNotice(u.d.notice, p.steps[k].result), '초안에 넣기', () => {
          u.d.notice = p.steps[k].result;
          markEdit();
          visit('edit');
        });
    }
  }
  async function roleAction(op, k) {
    if (op === 'tasks' || op === 'refresh') return replace(readTasks);
    if (op === 'task')
      return replace(async () => {
        const step = u.tasks[k];
        const t = await read('step', { action: 'get', id: step.id, step_id: step.step_id });
        if (!t) return;
        u.task = t;
        u.issue = 'temporary';
        u.response = '';
        paint();
      });
    if (!u.task || readOnlyMuse()) return;
    if (op === 'next') return submitStep('next');
    if (op === 'submit') {
      if (!u.response?.trim()) throw Error('제출할 비공개 초안을 적어 주세요.');
      return prompt(
        '비공개 초안 제출',
        note('관리자가 채택하기 전에는 다른 비서에게 전달되지 않습니다.') +
          `<div class="cp-paper">${h(u.response.trim())}</div>`,
        '관리자에게 제출',
        () => submitStep('submit'),
      );
    }
    if (op === 'issue')
      return prompt(
        '문제 보고',
        note(
          '작성 중인 초안은 전송하지 않습니다. 일시 오류는 5분, 15분 뒤에 다시 확인할 수 있고 인증 문제와 한도 소진은 보류됩니다.',
        ),
        '보고하고 중단',
        () => submitStep('issue'),
      );
  }
  async function click(btn) {
    if (!u || u.busy || !role || u.role !== role) return;
    closeMenu();
    const op = btn.dataset.value,
      k = btn.dataset.id;
    const session = u;
    if (isOwner() && op === 'diagnostic') return diagnose();
    if (isOwner() && op === 'diagnostic-stop') return u.diagnostic?.controller?.abort();
    const busy = $('#cp-busy'),
      surface = $('#cp-surface');
    try {
      let run;
      const block = writeBlock(op);
      if (block) throw Error(block);
      if (op === 'zoom' && modal.open) {
        const zoomed = btn.getAttribute('aria-pressed') === 'true';
        btn.setAttribute('aria-pressed', String(!zoomed));
        return;
      }
      if (op === 'confirm') {
        if (!modal.open || !u.pending) return;
        if (u.selectJob && !u.job) return error('복사할 업무를 선택하세요.');
        run = u.pending;
        u.pending = null;
        modal.close();
      } else run = () => (isOwner() ? ownerAction(op, k) : roleAction(op, k));
      session.busy = true;
      if (busy) busy.textContent = '처리 중입니다…';
      if (surface && op !== 'edit-notice') surface.inert = true;
      const errorEl = $('#composer .error');
      if (errorEl) errorEl.textContent = '';
      await run();
    } catch (e) {
      if (session === u && role && mode === 'compose') {
        if (modal.open) return error(e.message);
        const el = $('#composer .error');
        if (el) {
          el.textContent = e.message;
          el.focus();
        } else toast(e.message);
      }
    } finally {
      session.busy = false;
      if (surface) surface.inert = false;
      if (busy) busy.textContent = '';
    }
  }
  function refresh() {
    return click({ dataset: { value: 'refresh' } });
  }
  window.addEventListener('beforeunload', (event) => {
    if (!hasDraft(u) && !hasDraft(suspended)) return;
    event.preventDefault();
    event.returnValue = '';
  });
  return { page, click, input, reset, refresh, suspend, resume, hasLocalDraft, fromDebate, debateDraft };
})();
