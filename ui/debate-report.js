// A reviewed local copy. No assignment, project, server write or external file is required.
const debateReport = (() => {
  const headings = {
    summary: '토론 요약',
    goal: '논의할 내용',
    agreement: '합의한 내용',
    dissent: '반대와 소수 의견',
    pending: '남은 쟁점',
    recommendation: '추천안과 다음 조치',
  };
  const stages = { opening: '개회', round: '바퀴 정리', closing: '폐회' };
  const kinds = { speech: '발언', answer: '답변', question: '질문', note: '의견' };
  const button = (text, value, cls = 'light') =>
    action(
      text,
      'debate-report-op',
      value === 'download' ? 'download' : null,
      cls,
      'data-value="' + value + '"',
    );
  const author = (m) =>
    names[m.role] +
    '  ·  ' +
    m.round +
    '바퀴  ·  ' +
    (m.kind === 'moderation' ? stages[m.stage] : m.target ? '질문' : kinds[m.kind]) +
    ' #' +
    m.id +
    (m.target ? '  →  ' + names[m.target] : '') +
    (m.reply_to ? '  ·  #' + m.reply_to + '에 대한 답글' : '');
  function voteLines(d, conclusion) {
    if (!d.options?.length) return [];
    const tally = debateRules.tally(d);
    return [
      '비서별 마지막 투표 기준' + (tally.tie ? '  ·  최다 득표 동률' : ''),
      ...tally.items.map(
        (i) =>
          i.choice +
          1 +
          '번  ·  ' +
          i.label +
          '  ·  ' +
          i.count +
          '표' +
          (i.count ? '  ·  평균 ' + i.average.toFixed(1) + '점' : ''),
      ),
      conclusion.signal || '참여 ' + tally.voters + '명 / ' + d.participants.length + '명',
      conclusion.caution || '투표는 참고용이며 최종 결정을 대신하지 않습니다.',
    ];
  }

  // Only the reviewed fields are passed here. Text cannot control filenames,
  // XML tags, styles, relationships, commands or field instructions.
  function docx({ title, caption, sections, votes, statements }) {
    const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const style = (id, label, size, color, before, after, bold = false, extras = '') =>
      '<w:style w:type="paragraph" w:styleId="' +
      id +
      '"><w:name w:val="' +
      label +
      '"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr>' +
      (bold ? '<w:keepNext/>' : '') +
      '<w:spacing w:before="' +
      before +
      '" w:after="' +
      after +
      '"/>' +
      extras +
      '</w:pPr><w:rPr>' +
      (bold ? '<w:b/>' : '') +
      '<w:color w:val="' +
      color +
      '"/><w:sz w:val="' +
      size +
      '"/></w:rPr></w:style>';
    const styles =
      '<w:styles xmlns:w="' +
      ns +
      '">' +
      '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="맑은 고딕"/>' +
      '<w:color w:val="192F41"/><w:sz w:val="22"/><w:lang w:val="ko-KR" w:eastAsia="ko-KR"/>' +
      '</w:rPr></w:rPrDefault></w:docDefaults>' +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/>' +
      '<w:pPr><w:widowControl/><w:spacing w:after="60" w:line="325" w:lineRule="auto"/></w:pPr></w:style>' +
      style('ReportInfo', 'Report information', 19, '126654', 0, 100, true) +
      style('Title', 'Title', title.length > 48 ? 34 : 42, '000000', 0, 100, true) +
      style('Heading1', 'heading 1', 26, '086C60', 215, 65, true, '<w:outlineLvl w:val="0"/>') +
      style('Speaker', 'Speaker', 20, '355974', 115, 50, true) +
      style('Statement', 'Statement', 21, '192F41', 0, 75, false, '<w:ind w:left="250"/>') +
      style('Folio', 'Folio', 18, '486579', 0, 0) +
      '</w:styles>';
    const run = (s) => {
      if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u.test(s))
        throw Error('문서에서 지원하지 않는 문자가 있습니다. 내용을 확인해 주세요.');
      return (
        '<w:r><w:t xml:space="preserve">' +
        ieumOfficeEscape(s)
          .replace(/\r\n?|\n/g, '</w:t><w:br/><w:t xml:space="preserve">')
          .replaceAll('\t', '</w:t><w:tab/><w:t xml:space="preserve">') +
        '</w:t></w:r>'
      );
    };
    const p = (value, name = 'Normal') =>
      '<w:p><w:pPr><w:pStyle w:val="' + name + '"/></w:pPr>' + run(value) + '</w:p>';
    const body = [p(caption, 'ReportInfo'), p(title, 'Title')];
    for (const section of sections) body.push(p(section.label, 'Heading1'), p(section.text));
    if (votes.length) body.push(p('투표 집계', 'Heading1'), ...votes.map((line) => p(line)));
    if (statements.length) {
      body.push(p('선택한 발언', 'Heading1'));
      for (const m of statements) body.push(p(m.label, 'Speaker'), p(m.text, 'Statement'));
    }
    const footer =
      '<w:ftr xmlns:w="' +
      ns +
      '"><w:p><w:pPr><w:pStyle w:val="Folio"/>' +
      '<w:pBdr><w:top w:val="single" w:sz="6" w:space="6" w:color="B3D5CF"/></w:pBdr>' +
      '<w:tabs><w:tab w:val="right" w:pos="9524"/></w:tabs></w:pPr>' +
      run(caption) +
      '<w:r><w:tab/></w:r><w:fldSimple w:instr="PAGE">' +
      run('1') +
      '</w:fldSimple></w:p></w:ftr>';
    const xml =
      '<w:document xmlns:w="' +
      ns +
      '" xmlns:r="' +
      rel +
      '"><w:body>' +
      body.join('') +
      '<w:sectPr><w:footerReference w:type="default" r:id="rId2"/><w:pgSz w:w="11906" w:h="16838"/>' +
      '<w:pgMar w:top="1080" w:right="1191" w:bottom="1190" w:left="1191" w:header="540" w:footer="630" w:gutter="0"/>' +
      '</w:sectPr></w:body></w:document>';
    return ieumOfficePackage('word', [
      ['document.xml', 'officeDocument', 'wordprocessingml.document.main', xml],
      ['styles.xml', 'styles', 'wordprocessingml.styles', styles],
      ['footer1.xml', 'footer', 'wordprocessingml.footer', footer],
    ]);
  }

  let current;
  const permitted = () => !DEMO && !agentView && isOwner() && mode === 'debate' && !!state?.compose_workspace;
  function reset() {
    current = null;
    if ($('#debate-report')) {
      modal.close();
      modal.innerHTML = '';
    }
  }
  function open(d) {
    if (
      !permitted() ||
      !Number.isSafeInteger(d?.id) ||
      d.id < 1 ||
      !Number.isSafeInteger(d.version) ||
      d.version < 1
    )
      throw Error('토론을 확인하지 못했습니다. 화면을 새로고침한 뒤 다시 여세요.');
    const draft = !(d.status === 'final' && d.report);
    // Older saved rooms have the same five report fields. Label those fields
    // for their mode without rewriting any original answer or vote.
    const conclusion = d.conclusion || (d.mode ? debateRules.conclusion(d) : {});
    const labels = { ...headings, ...conclusion.labels };
    const caption =
      (conclusion.title ? conclusion.title + '  ·  ' : '') +
      '토론 보고서' +
      (draft ? ' 초안' : '') +
      '  ·  토론 #' +
      d.id +
      '  ·  기록 버전 ' +
      d.version;
    const statements = d.messages
      .filter(
        (m) =>
          Object.hasOwn(kinds, m.kind) ||
          (m.kind === 'moderation' && m.role === 'pickle' && Object.hasOwn(stages, m.stage)),
      )
      .map((m) => ({ id: m.id, label: author(m), text: m.text }));
    const votes = voteLines(d, conclusion);
    const fields = Object.keys(headings).map((key) => {
      const label = labels[key];
      const question = conclusion.questions?.[key];
      const value = key === 'goal' ? d.goal : draft ? '' : d.report[key];
      const include = key !== 'goal' && !!value;
      return `<div>
        <label><input type="checkbox" id="dr-include-${key}" ${include ? 'checked' : ''}>${h(label)}</label>
        ${question ? `<small id="dr-help-${key}">${h(question)}</small>` : ''}
        <textarea id="dr-field-${key}" aria-label="${h(label)}" ${question ? `aria-describedby="dr-help-${key}"` : ''} rows="${value ? 3 : 2}" data-section="${key}"
          placeholder="입력하면 이 항목이 포함됩니다." autocomplete="off">${h(value)}</textarea>
        </div>`;
    });
    dialog(
      '토론 보고서 만들기',
      `<section id="debate-report">
      <div class="dr-context"><b>${h(caption)}</b>
      ${conclusion.goal ? `<p>${h(conclusion.goal)}</p>` : ''}
      ${!votes.length && conclusion.caution ? `<p>${h(conclusion.caution)}</p>` : ''}
      <p>${draft ? '피클의 최종 보고 전이므로 초안으로 표시됩니다.' : '피클의 최종 보고를 불러왔습니다. 필요한 부분만 남기고 수정하세요.'}
       첨부 파일은 제외됩니다. 편집과 내려받기는 이 기기에서만 진행하며 토론 기록은 바뀌지 않습니다.</p></div>
      <label for="dr-title">보고서 제목 <small>최대 160자</small></label>
      <textarea id="dr-title" rows="2" autocomplete="off" required>${h(d.title)}</textarea>
      <details ${draft ? '' : 'open'}><summary>보고서 본문</summary>
       <p>체크한 항목만 문서에 들어갑니다. 각 항목은 6,000자까지 작성할 수 있습니다. 요약과 원문에 비공개 내용이 있는지 확인하세요.</p>
       <div class="dr-sections">${fields.join('')}</div>
      </details>
      <details open><summary>발언 선택 <span id="dr-count"></span></summary>
       ${
         statements.length
           ? `<div class="dr-tools">${button('전체 선택', 'select', 'flat')}${button('선택 해제', 'clear', 'flat')}</div>
       <div class="dr-statements">${statements
         .map(
           (m) =>
             `<label><input type="checkbox" id="dr-msg-${h(m.id)}"><span><b>${h(m.label)}</b><span class="dr-quote">${h(m.text)}</span></span></label>`,
         )
         .join('')}</div>`
           : '<p>선택할 발언이 없습니다.</p>'
       }
      </details>
      ${
        votes.length
          ? `<div class="dr-votes"><label><input id="dr-votes" type="checkbox">투표 집계 포함</label>
        <p>${votes.map(h).join('<br>')}</p><small>개별 투표 사유는 포함하지 않습니다.</small></div>`
          : ''
      }
      <div class="dr-actions"><small id="dr-total" aria-live="polite"></small>
        <div>${button('취소', 'cancel')}${button('워드로 내려받기', 'download', 'primary')}</div></div>
    </section>`,
    );
    current = {
      root: $('#debate-report'),
      workspace: state.compose_workspace,
      id: d.id,
      version: d.version,
      draft,
      labels,
      caption,
      votes,
      statements,
    };
    modal.addEventListener(
      'close',
      () => {
        if (!modal.open) current = null;
      },
      { once: true },
    );
    update();
  }
  const active = () =>
    current &&
    permitted() &&
    current.workspace === state.compose_workspace &&
    modal.open &&
    current.root === $('#debate-report');
  function selection() {
    const sections = Object.keys(headings).filter((key) => $('#dr-include-' + key).checked);
    const statements = current.statements.filter((m) => $('#dr-msg-' + m.id).checked);
    const votes = $('#dr-votes')?.checked ? current.votes : [];
    return { sections, statements, votes };
  }
  function update() {
    const { sections, statements, votes } = selection();
    $('#dr-count').textContent = statements.length + ' / ' + current.statements.length;
    $('#dr-total').textContent =
      '본문 ' +
      sections.length +
      '개 · 발언 ' +
      statements.length +
      '개' +
      (votes.length ? ' · 투표 집계' : '');
  }
  function input(el) {
    if (!active() || !current.root.contains(el)) return;
    const key = el.dataset.section;
    if (Object.hasOwn(headings, key)) $('#dr-include-' + key).checked = !!el.value.trim();
    update();
  }
  function click(btn) {
    if (!active() || !current.root.contains(btn)) return;
    if (typeof error === 'function') error('');
    const op = btn.dataset.value;
    if (op === 'cancel') return reset();
    if (op === 'select' || op === 'clear') {
      for (const m of current.statements) $('#dr-msg-' + m.id).checked = op === 'select';
      return update();
    }
    if (op !== 'download') return;
    const value = (id, label, max = 6000) => {
      const el = $(id);
      if (!el.value.trim() || el.value.length > max) {
        const disclosure = el.closest('details');
        if (disclosure) disclosure.open = true;
        el.focus();
        throw Error(label + ' 항목을 1~' + max + '자로 작성하세요.');
      }
      return el.value;
    };
    const title = value('#dr-title', '보고서 제목', 160);
    const { sections, statements, votes } = selection();
    if (!sections.length && !statements.length && !votes.length)
      throw Error('본문이나 발언, 투표 집계를 하나 이상 선택하세요.');
    const data = docx({
      title,
      caption: current.caption,
      sections: sections.map((k) => ({
        label: current.labels[k],
        text: value('#dr-field-' + k, current.labels[k]),
      })),
      statements,
      votes,
    });
    const a = document.createElement('a');
    const url = URL.createObjectURL(
      new Blob([data], {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }),
    );
    a.href = url;
    a.download =
      '이음_토론_' + current.id + '_v' + current.version + (current.draft ? '_초안' : '_보고서') + '.docx';
    document.body.append(a);
    try {
      a.click();
    } finally {
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
    toast('워드 파일을 내려받습니다. 기기의 다운로드 목록을 확인하세요.');
  }
  return { open, reset, click, input };
})();
