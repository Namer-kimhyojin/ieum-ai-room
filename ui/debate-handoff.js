// Review the exact copy first. Job creation is the only network write here.
const debateHandoff = (() => {
  let pending;
  const jobFields = [
    ['title', '업무 제목', 160, 0, true],
    ['source', '공유 원문', 20000, 8, true],
  ];
  const standard = {
    summary: '요약',
    agreement: '합의',
    dissent: '이견',
    pending: '미결',
    recommendation: '추천안',
  };
  function conclusion(d) {
    const profile =
      d.conclusion || (d.mode && typeof debateRules !== 'undefined' && debateRules.conclusion?.(d)) || {};
    const caption = (text, fallback) =>
      typeof text === 'string' && text.trim() && text.length <= 36 && !/[\r\n]/.test(text)
        ? text.trim()
        : fallback;
    return {
      title: caption(profile.title, '최종 보고'),
      labels: Object.fromEntries(
        Object.entries(standard).map(([key, base]) => [key, caption(profile.labels?.[key], base)]),
      ),
      signal: typeof profile.signal === 'string' ? profile.signal.trim() : '',
      caution: typeof profile.caution === 'string' ? profile.caution.trim() : '',
    };
  }
  const docFields = (labels) => [
    ['title', '행사명', composeLimits.title, 0, true],
    ['purpose', '목적 · ' + labels.summary, composeLimits.purpose, 4],
    ['preparation', '준비 사항 · ' + labels.pending, composeLimits.preparation, 3],
    ['request', '추가 요청과 제외 조건 · ' + labels.recommendation, composeLimits.request, 4],
  ];
  function reset() {
    pending = null;
    if ($('#debate-handoff')) {
      modal.close();
      modal.innerHTML = '';
    }
  }
  function begin(d, kind) {
    if (
      DEMO ||
      agentView ||
      !isOwner() ||
      mode !== 'debate' ||
      d?.status !== 'final' ||
      !d.report ||
      !Number.isSafeInteger(d.id) ||
      d.id <= 0 ||
      !Number.isSafeInteger(d.version) ||
      d.version <= 0
    )
      throw Error('관리자가 최종 보고가 완료된 토론에서 진행할 수 있습니다.');
    return {
      kind,
      id: d.id,
      version: d.version,
      workspace: state?.compose_workspace,
      conclusion: conclusion(d),
    };
  }
  function view(ctx, heading, help, fields, values, extra, confirm) {
    const controls = fields
      .map(([key, label, max, rows, required]) => {
        const value = h(values[key]);
        const attrs = `id="dh-${key}" autocomplete="off" aria-describedby="dh-${key}-count" ${required ? 'required' : ''}`;
        return `<label class="cp-field">${h(label)}
        ${rows ? `<textarea ${attrs} rows="${rows}">${value}</textarea>` : `<input type="text" ${attrs} value="${value}">`}
        <small id="dh-${key}-count"></small></label>`;
      })
      .join('');
    pending = ctx;
    dialog(
      heading,
      `<section class="cp cp-confirm" id="debate-handoff">
      <p class="cp-note">토론 #${ctx.id} · ${h(ctx.conclusion.title)}<br>${help}</p>
      <div class="cp-stack">${typeof extra === 'function' ? extra(controls) : controls + extra}</div>
      <div class="cp-actions">${action('취소', 'debate-handoff-cancel')}${action(confirm, 'debate-' + ctx.kind + '-save', null, 'primary')}</div>
    </section>`,
    );
    // The report can exceed the document template's field limits. Show the full
    // original with a live counter and ask the owner to shorten it explicitly.
    for (const [key, , max] of fields) {
      const input = $('#dh-' + key),
        count = $('#dh-' + key + '-count');
      const update = () => {
        const n = input.value.trim().length;
        input.setAttribute('aria-invalid', String(n > max));
        count.textContent = n + ' / ' + max + '자' + (n > max ? ' · ' + (n - max) + '자를 줄여 주세요.' : '');
      };
      input.addEventListener('input', update);
      update();
    }
  }
  function job(d, refresh) {
    const ctx = begin(d, 'job');
    if (d.job_id) throw Error('이미 연결한 후속 업무가 있습니다.');
    ctx.refresh = refresh;
    ctx.eligible = workers.filter((r) => d.participants.includes(r));
    const { labels } = ctx.conclusion;
    const source = ['recommendation', 'agreement', 'dissent', 'pending']
      .filter((key) => d.report[key])
      .map((key) => '[' + labels[key] + ']\n' + d.report[key])
      .join('\n\n');
    const recipients = ctx.eligible
      .map(
        (r) =>
          `<label class="cp-check"><input id="dh-${r}" type="checkbox" autocomplete="off">${names[r]}</label>`,
      )
      .join('');
    view(
      ctx,
      '업무로 만들기',
      '아래 제목과 원문을 피클과 선택한 담당에게 공유합니다. 발언 기록과 첨부 파일은 복사하지 않습니다. 공유할 내용만 남겨 주세요.',
      jobFields,
      { title: d.title, source },
      `<fieldset><legend>누가 할까요</legend><div class="cp-actions">${recipients}</div></fieldset>
       <label class="cp-field">어떻게 할까요<select id="dh-workflow">
         <option value="sequential" selected>차례대로 이어서 · 고른 순서대로</option>
         <option value="parallel">동시에 따로 · 각자 검토</option>
       </select></label>
       <small>‘차례대로 이어서’를 고르면 앞 비서가 공유한 결과를 다음 비서가 받습니다. 앱의 예약은 바뀌지 않습니다.</small>`,
      '공유에 동의하고 업무 등록',
    );
  }
  function excerpts(d, profile) {
    const { labels } = profile;
    const report = [
      ['summary', labels.summary, 'purpose'],
      ['agreement', labels.agreement, 'schedule'],
      ['dissent', labels.dissent, 'preparation'],
      ['pending', labels.pending, 'preparation'],
      ['recommendation', labels.recommendation, 'request'],
    ];
    const items = report.map(([key, ref, target]) => ({
      key,
      label: profile.title + ' · ' + ref,
      ref,
      target,
      text: d.report[key],
    }));
    for (const [key, ref] of [
      ['signal', '투표 집계'],
      ['caution', '유의 사항'],
    ]) {
      if (profile[key])
        items.push({ key, ref, label: '판단 참고 · ' + ref, target: 'preparation', text: profile[key] });
    }
    const stages = { opening: '개회', round: '바퀴 정리', closing: '폐회' };
    const kinds = { speech: '발언', question: '질문', answer: '답변', note: '의견' };
    for (const m of d.messages || []) {
      if (
        !Number.isSafeInteger(m.id) ||
        m.id < 1 ||
        !Number.isSafeInteger(m.round) ||
        m.round < 1 ||
        !(
          Object.hasOwn(kinds, m.kind) ||
          (m.kind === 'moderation' && m.role === 'pickle' && Object.hasOwn(stages, m.stage))
        ) ||
        !Object.hasOwn(names, m.role) ||
        (m.role !== 'owner' && !d.participants.includes(m.role))
      )
        continue;
      const ref = (m.kind === 'moderation' ? stages[m.stage] : kinds[m.kind]) + ' #' + m.id;
      items.push({
        key: 'm' + m.id,
        ref,
        label:
          m.round +
          '회차 · ' +
          names[m.role] +
          ' · ' +
          ref +
          (m.target && Object.hasOwn(names, m.target) ? ' → ' + names[m.target] : '') +
          (Number.isSafeInteger(m.reply_to) ? ' · #' + m.reply_to + '에 대한 답글' : ''),
        target: 'purpose',
        text: m.text,
      });
    }
    return new Map(
      items.filter((it) => typeof it.text === 'string' && it.text.trim()).map((it) => [it.key, it]),
    );
  }
  function picker(ctx, controls, replace, title) {
    const { draft } = ctx;
    const current = draft.editing ? (draft.project ? '제작 #' + draft.project : '작성 중인 초안') : '새 초안';
    const notice = draft.locked
      ? '완료한 문서는 유지하고 새 초안으로 엽니다.'
      : draft.editing
        ? current + ' · ' + (draft.title || '행사명 미정') + '의 기존 내용 아래에 추가합니다.'
        : '새 초안에 선택한 부분만 넣습니다.';
    return `<label class="cp-field">가져오는 방법
      <select id="dh-mode" autocomplete="off">
        <option value="excerpt"${draft.editing ? ' selected' : ''}>필요한 부분만 추가 · ${current}</option>
        <option value="report"${draft.editing ? '' : ' selected'}>${h(ctx.conclusion.title)}에서 새 초안 만들기</option>
      </select></label>
      ${ctx.conclusion.caution ? `<small class="dh-privacy">${h(ctx.conclusion.caution)} ‘필요한 부분만 추가’에서 판단 참고 항목도 선택할 수 있습니다.</small>` : ''}
      <section id="dh-auto" class="cp-stack">${controls}
      ${
        replace
          ? `<div class="cp-note warn">저장하지 않은 내용이 있습니다. 현재 초안에 덧붙이려면 ‘필요한 부분만 추가’를 선택하세요.
       <label class="cp-check"><input id="dh-discard" type="checkbox" autocomplete="off">저장하지 않은 변경 사항을 버리고 새로 작성합니다.</label></div>`
          : ''
      }
      </section>
      <section id="dh-picker" class="cp-stack">
        <p class="dh-caption">${h(notice)} 필요한 대목을 편집한 뒤 ‘이 부분 추가’를 누르세요.</p>
        ${draft.editing ? '' : `<label class="cp-field">행사명<input id="dh-new-title" value="${h(title)}" autocomplete="off"></label>`}
        <label class="cp-field">가져올 부분
          <select id="dh-origin" autocomplete="off"><option value="" selected>보고 항목 또는 발언 선택</option>
            ${[...ctx.items].map(([key, item]) => `<option value="${h(key)}">${h(item.label)}</option>`).join('')}
          </select>
        </label>
        <section id="dh-piece" class="cp-stack">
          <label class="cp-field">넣을 항목
            <select id="dh-target" autocomplete="off">
              ${Object.entries(draft.targets)
                .map(([key, label]) => `<option value="${key}">${h(label)}</option>`)
                .join('')}
            </select>
          </label>
          <details id="dh-prior"><summary>이미 입력한 내용 확인</summary><p id="dh-existing"></p></details>
          <details id="dh-compare"><summary>선택한 원문과 비교</summary><p id="dh-original"></p></details>
          <label class="cp-field">발췌한 내용 편집
            <textarea id="dh-text" aria-describedby="dh-count" autocomplete="off" rows="5"></textarea>
            <small id="dh-count" role="status"></small>
          </label>
          <div class="dh-buttons">${action('이 부분 추가', 'debate-doc-insert', 'plus')}</div>
        </section>
        <section id="dh-queue">
          <div class="dh-buttons"><strong>초안에 추가할 내용</strong>${action('마지막 추가 취소', 'debate-doc-revert', null, 'flat')}</div>
          <section id="dh-selected"></section>
          <small id="dh-trace"></small>
        </section>
      </section>
      <small class="dh-privacy">출처에는 토론 번호와 선택한 항목·발언 번호가 남습니다. 배정 전에 개인정보와 내부 의견을 확인하세요.</small>`;
  }
  function renderPicker(ctx) {
    const alert = $('#modal .error');
    if (alert) alert.textContent = '';
    const { draft, pieces } = ctx;
    const excerpt = $('#dh-mode').value === 'excerpt';
    $('#dh-picker').hidden = !excerpt;
    $('#dh-auto').hidden = excerpt;
    $('#dh-piece').hidden = !$('#dh-origin').value;
    $('#dh-queue').hidden = !pieces.length;
    const { result, trace } = pieces.length ? draft.preview(pieces) : { result: draft.fields, trace: '' };
    $('#dh-selected').innerHTML = pieces
      .map(
        (p) =>
          `<div class="dh-selection"><strong>${h(p.label)} → ${h(draft.targets[p.target])}</strong><p>${h(p.text)}</p></div>`,
      )
      .join('');
    $('#dh-trace').textContent = trace ? '행사명 출처 · ' + trace : '';
    const count = () => {
      const target = $('#dh-target').value;
      if (!Object.hasOwn(draft.targets, target)) return;
      const base = result[target];
      const n = base.length + (base ? 1 : 0) + $('#dh-text').value.trim().length;
      const max = composeLimits[target];
      $('#dh-text').setAttribute('aria-invalid', String(n > max));
      $('#dh-existing').textContent = base;
      $('#dh-prior').hidden = !base;
      $('#dh-count').textContent =
        '추가 후 ' + n + ' / ' + max + '자' + (n > max ? ' · ' + (n - max) + '자를 줄여 주세요.' : '');
    };
    const remember = () => {
      const key = $('#dh-origin').value;
      if (ctx.items.has(key))
        ctx.edits.set(key, {
          ...ctx.items.get(key),
          text: $('#dh-text').value,
          target: $('#dh-target').value,
        });
      count();
    };
    $('#dh-target').onchange = remember;
    $('#dh-text').oninput = remember;
    count();
  }
  function selectPiece(ctx, item) {
    $('#dh-origin').value = item?.key || '';
    $('#dh-text').value = item?.text || '';
    $('#dh-target').value = item?.target || 'purpose';
    $('#dh-original').textContent = ctx.items.get(item?.key)?.text || '';
    $('#dh-compare').open = false;
    $('#dh-prior').open = false;
    renderPicker(ctx);
  }
  function stage(ctx, undo) {
    ctx.draft.guard();
    const origin = $('#dh-origin');
    if (undo) {
      if (origin.value) throw Error('먼저 현재 발췌를 추가하거나 선택을 해제하세요.');
      return selectPiece(ctx, ctx.pieces.pop());
    }
    const item = ctx.items.get(origin.value);
    const text = $('#dh-text').value.trim();
    const target = $('#dh-target').value;
    if (!item || !text) throw Error('가져올 부분과 내용을 확인하세요.');
    if (ctx.pieces.some((p) => p.key === item.key && p.text === text && p.target === target))
      throw Error('이 항목에 이미 추가한 내용입니다.');
    const next = [...ctx.pieces, { ...item, text, target }];
    ctx.draft.preview(next);
    ctx.pieces = next;
    selectPiece(ctx);
    origin.focus();
  }
  function documentDraft(d) {
    const ctx = begin(d, 'doc');
    const { summary, pending: questions, recommendation } = d.report;
    const replace = composer.hasLocalDraft();
    ctx.draft = composer.debateDraft(d.id);
    ctx.items = excerpts(d, ctx.conclusion);
    ctx.fields = docFields(ctx.conclusion.labels);
    ctx.pieces = [];
    ctx.edits = new Map();
    view(
      ctx,
      '문서 파일 만들기로 가져가기',
      '이 탭의 초안만 바뀝니다. 저장과 비서 배정은 문서 파일 만들기에서 따로 진행하세요.',
      ctx.fields,
      { title: d.title, purpose: summary, preparation: questions, request: recommendation },
      (controls) => picker(ctx, controls, replace, d.title),
      '초안에 반영',
    );
    $('#dh-mode').onchange = () => renderPicker(ctx);
    $('#dh-origin').onchange = () => {
      const key = $('#dh-origin').value;
      selectPiece(ctx, ctx.edits.get(key) || ctx.items.get(key));
    };
    selectPiece(ctx);
  }
  function values(fields) {
    const result = {};
    for (const [key, label, max, , required] of fields) {
      const input = $('#dh-' + key);
      const value = input.value.trim();
      if ((required && !value) || value.length > max) {
        input.focus();
        throw Error(
          label + ' 항목을 ' + (required ? '1~' + max + '자로' : max + '자 이내로') + ' 입력하세요.',
        );
      }
      result[key] = value;
    }
    return result;
  }
  function current(ctx) {
    return pending === ctx && isOwner() && state?.compose_workspace === ctx.workspace && mode === 'debate';
  }
  async function click(btn) {
    const ctx = pending;
    if (!ctx || ctx.busy || !modal.open || !modal.contains(btn)) return;
    const op = btn.dataset.action;
    if (op === 'debate-handoff-cancel') return reset();
    if (!current(ctx)) return;
    if (ctx.kind === 'doc' && $('#dh-mode').value === 'excerpt') {
      if (op === 'debate-doc-insert') return stage(ctx, false);
      if (op === 'debate-doc-revert') return stage(ctx, true);
    }
    if (op !== 'debate-' + ctx.kind + '-save') return;
    if (ctx.kind === 'doc') {
      ctx.draft.guard();
      if ($('#dh-mode').value === 'excerpt') {
        if ($('#dh-origin').value) throw Error('‘이 부분 추가’를 누르거나 가져올 부분의 선택을 해제하세요.');
        ctx.draft.append(ctx.pieces, $('#dh-new-title')?.value.trim());
      } else {
        const draft = values(ctx.fields);
        const { labels } = ctx.conclusion;
        const refs = [
          draft.purpose && labels.summary,
          draft.preparation && labels.pending,
          draft.request && labels.recommendation,
        ].filter(Boolean);
        composer.fromDebate(ctx.id, draft, $('#dh-discard')?.checked === true);
        if (refs.length)
          composer.input({
            dataset: { cp: 'sources.title' },
            value: '토론 #' + ctx.id + ' 최종 보고 · ' + refs.join('·'),
          });
      }
      reset();
      history.replaceState(null, '', '/room#compose');
      switchBoard('compose');
      window.scrollTo(0, 0);
      toast('초안에 반영했습니다. 출처와 내용을 확인한 뒤 직접 저장하세요.');
      return;
    }
    const { title, source } = values(jobFields);
    const roles = ctx.eligible.filter((r) => $('#dh-' + r).checked);
    if (!roles.length) throw Error('토론에 참여한 담당 비서를 한 명 이상 선택하세요.');
    const workflow = $('#dh-workflow').value;
    if (!['sequential', 'parallel'].includes(workflow)) throw Error('진행 방식을 선택하세요.');
    const payload = {
      action: 'followup',
      id: ctx.id,
      version: ctx.version,
      title,
      source,
      roles,
      workflow,
      consent: true,
    };
    const operation = JSON.stringify(payload);
    if (ctx.operation !== operation) {
      ctx.operation = operation;
      ctx.request = crypto.randomUUID();
    }
    const panel = $('#debate-handoff');
    panel.inert = ctx.busy = true;
    try {
      const saved = await api('debate', { ...payload, request_id: ctx.request });
      if (!current(ctx)) return;
      if (!Number.isSafeInteger(saved?.job_id) || saved.job_id < 1)
        throw Error('후속 업무 번호를 확인하지 못했습니다. 업무함에서 등록 여부를 확인하세요.');
      reset();
      let message = '후속 업무 #' + saved.job_id + '을 등록했습니다.';
      try {
        await ctx.refresh();
      } catch {
        message += ' 목록을 새로고침해 주세요.';
      }
      if (isOwner() && state?.compose_workspace === ctx.workspace) toast(message);
    } finally {
      panel.inert = ctx.busy = false;
    }
  }
  return { document: documentDraft, job, click, reset };
})();
