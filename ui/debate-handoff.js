// Review the exact copy first. Job creation is the only network write here.
const debateHandoff = (() => {
  let pending;
  const jobFields = [
    ['title', '업무 제목', 160, 0, true],
    ['source', '공유 원문', 20000, 8, true],
  ];
  const docFields = [
    ['title', '행사명', composeLimits.title, 0, true],
    ['purpose', '목적 · 토론 요약', composeLimits.purpose, 4],
    ['preparation', '준비 사항 · 남은 쟁점', composeLimits.preparation, 3],
    ['request', '추가 요청과 제외 조건 · 추천안', composeLimits.request, 4],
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
    return { kind, id: d.id, version: d.version, workspace: state?.compose_workspace };
  }
  function view(ctx, heading, help, fields, values, extra, confirm) {
    const controls = fields
      .map(([key, label, max, rows, required]) => {
        const value = h(values[key]);
        const attrs = `id="dh-${key}" autocomplete="off" aria-describedby="dh-${key}-count" ${required ? 'required' : ''}`;
        return `<label class="cp-field">${label}
        ${rows ? `<textarea ${attrs} rows="${rows}">${value}</textarea>` : `<input type="text" ${attrs} value="${value}">`}
        <small id="dh-${key}-count"></small></label>`;
      })
      .join('');
    pending = ctx;
    dialog(
      heading,
      `<section class="cp cp-confirm" id="debate-handoff">
      <p class="cp-note">토론 #${ctx.id} · ${help}</p>
      <div class="cp-stack">${controls}${extra}</div>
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
    const { recommendation, agreement, pending: questions } = d.report;
    const source = `[추천안과 다음 조치]\n${recommendation}\n\n[합의한 내용]\n${agreement}\n\n[남은 쟁점]\n${questions}`;
    const recipients = ctx.eligible
      .map(
        (r) =>
          `<label class="cp-check"><input id="dh-${r}" type="checkbox" autocomplete="off">${names[r]}</label>`,
      )
      .join('');
    view(
      ctx,
      '후속 업무 만들기',
      '아래 제목과 원문을 피클과 선택한 담당에게 공유합니다. 발언 기록과 첨부 파일은 복사하지 않습니다. 공유할 내용만 남겨 주세요.',
      jobFields,
      { title: d.title, source },
      `<fieldset><legend>담당 비서 선택</legend><div class="cp-actions">${recipients}</div></fieldset>
       <label class="cp-field">진행 방식<select id="dh-workflow">
         <option value="sequential" selected>순차 협업 · 선택한 담당 순서대로</option>
         <option value="parallel">병렬 협업 · 각자 검토</option>
       </select></label>
       <small>순차 협업에서는 다음 담당에게 앞 단계의 공유 결과가 전달됩니다. 앱의 실행 일정은 바뀌지 않습니다.</small>`,
      '공유에 동의하고 업무 등록',
    );
  }
  function documentDraft(d) {
    const ctx = begin(d, 'doc');
    const { summary, pending: questions, recommendation } = d.report;
    const replace = composer.hasLocalDraft();
    view(
      ctx,
      '문서 제작으로 가져오기',
      '아래 내용을 이 탭에 새 초안으로 엽니다. 행사 정보는 직접 확인해 주세요. 저장하거나 다른 비서에게 보내지 않습니다.',
      docFields,
      { title: d.title, purpose: summary, preparation: questions, request: recommendation },
      replace
        ? `<div class="cp-note warn">문서 제작에 저장하지 않은 내용이 있습니다. 보관하려면 취소하고 먼저 저장하세요.
       <label class="cp-check"><input id="dh-discard" type="checkbox" autocomplete="off">저장하지 않은 변경 사항을 버리고 새로 작성합니다.</label></div>`
        : '',
      '문서 초안 열기',
    );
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
    if (op !== 'debate-' + ctx.kind + '-save' || !current(ctx)) return;
    if (ctx.kind === 'doc') {
      const draft = values(docFields);
      composer.fromDebate(ctx.id, draft, $('#dh-discard')?.checked === true);
      reset();
      history.replaceState(null, '', '/room#compose');
      switchBoard('compose');
      window.scrollTo(0, 0);
      toast('새 문서 초안을 열었습니다. 확인 후 직접 저장하세요.');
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
