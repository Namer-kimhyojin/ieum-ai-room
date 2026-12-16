// The site presents only fixed synthetic prompts. The answer key stays outside
// every transfer payload. Neither candidate text nor identifiers are persisted.
const assignmentCheck = (() => {
  const key = 'assignment-check';
  const limit = 1024 * 1024;
  let local,
    first,
    latest,
    attempts = 0,
    warning = '',
    serial = 0;
  function spec() {
    const { question, baseline, cases } = assignmentSamples;
    return {
      matrix: cases,
      header: { set: question.set, input_sha256: question.input_sha256 },
      key_sha256: baseline.key_sha256,
    };
  }
  function copyBody() {
    const { question, template } = assignmentSamples;
    return (
      '가상 업무 20건을 분류해 줘. 이음에 접속하거나 실제 업무를 등록하지 마. 아래 문제의 instructions에 따라 빈 답안을 채우고 답안 JSON 한 개만 반환해 줘.\n\n문제\n' +
      JSON.stringify(question) +
      '\n\n빈 답안\n' +
      JSON.stringify(template)
    );
  }
  function line(title, result) {
    if (!result) return '';
    const omitted = result.mismatches.map((row) => {
      // The CLI counts every non-required role in "extra", including a
      // forbidden one. Do not count the same role twice in the display.
      const extra = row.extra.filter((k) => !row.forbidden.includes(k));
      const parts = [
        ['필수 누락', row.missing],
        ['금지 위반', row.forbidden],
        ['기타 추가', extra],
      ]
        .filter(([, items]) => items.length)
        .map(([label, items]) => label + ' ' + items.map((k) => names[k]).join('·'));
      return '<li>' + h(row.id + ' · ' + parts.join(' / ')) + '</li>';
    });
    const extras = result.mismatches.filter((r) => r.extra.some((k) => !r.forbidden.includes(k))).length;
    return `<p><strong>${h(title)} · ${result.exact}/${result.total}건 일치</strong> · ${result.threshold_met ? '기준 충족' : '기준 미달'}<br>필수 누락 ${result.missing}건 · 금지 위반 ${result.forbidden}건 · 기타 추가 ${extras}건</p>${omitted.length ? '<details><summary>불일치 ' + omitted.length + '건 확인</summary><ul>' + omitted.join('') + '</ul></details>' : ''}`;
  }
  function summary() {
    return (
      (warning ? '<p role="alert">' + h(warning) + '</p>' : '') +
      line('이음 현재 규칙 재시험', local) +
      (first ? line('피클 회신 첫 채점', first) : '<p>피클 회신 미측정</p>') +
      line('피클 회신 재채점 ' + (attempts - 1) + '회', latest)
    );
  }
  const button = (label, value, cls = 'light') => action(label, key, null, cls, 'data-value="' + value + '"');
  function panel() {
    const sample = assignmentSamples.baseline;
    return `<details class="assignment-check" data-panel="${key}" ${expandedPanels.has(key) ? 'open' : ''}>
      <summary>담당 추천 비교 · 가상 업무 20건 <span class="optional-check">선택 시험</span></summary>
      <p>담당 추천 결과가 궁금할 때만 실행하세요. 피클에게 시험 자료를 보내거나 답안을 등록하지 않아도 됩니다.</p>
      <p>이음 1.3.0 최초 평가에서 ${sample.exact}건이 일치했습니다. 여기서는 같은 문제로 이음과 피클의 답을 따로 채점합니다. 새 업무에 대한 정확도는 새 표본으로 확인하세요.</p>
      <p>일치 18건 이상, 필수 누락과 금지 위반 각각 0건이 기준입니다. 피클의 실제 호출 여부는 대화 기록과 대조하세요. 채점 결과로 자동 배정을 켜지 않습니다.</p>
      <div class="actions">${button('이음 재시험', 'local')}</div>
      <h4>피클에 보낼 자료</h4>
      <p>문제와 빈 답안을 복사해 피클에 보내세요. 파일로 전달하려면 아래 두 JSON만 첨부하세요.</p>
      <span id="assignment-request" hidden>${h(copyBody())}</span>
      <div class="actions">${action('시험 요청과 자료 복사', 'clip', 'copy', 'light', 'data-target="assignment-request"')}${button('문제 받기', 'question')}${button('빈 답안 받기', 'template')}</div>
      <label for="assignment-text">피클이 반환한 답안 JSON 붙여넣기</label>
      <textarea id="assignment-text" rows="4" autocomplete="off" spellcheck="false" maxlength="${limit}" placeholder="답안 한 개만 붙여넣으세요."></textarea>
      <div class="actions">${button('붙여넣은 답안 채점', 'score', 'primary')}${button('비교 결과 지우기', 'clear')}</div>
      <label for="assignment-file">또는 JSON 파일을 선택해 바로 채점</label>
      <input id="assignment-file" type="file" accept=".json,application/json">
      <p>1 MiB 이내의 답안만 사용하세요. 이 기기에서만 처리합니다. 첫 채점과 최근 재채점 점수는 이 창을 새로고침하거나 지울 때까지 표시됩니다.</p>
      <div id="assignment-results" role="status" aria-live="polite">${summary()}</div>
    </details>`;
  }
  function render() {
    const el = $('#assignment-results');
    if (el) el.innerHTML = summary();
  }
  function score(text) {
    if (text.length > limit || new TextEncoder().encode(text).length > limit) throw new Error('size');
    const result = assignmentScore.scoreReply(JSON.parse(text), spec());
    if (!first) first = result;
    else latest = result;
    attempts++;
    warning = '';
  }
  function failed() {
    warning =
      '채점하지 못했습니다. 같은 문제의 답안 JSON 한 개(1 MiB 이내)에 20개 번호를 한 번씩 넣고 roles를 중복 없는 코드 배열로 채워 주세요. 담당이 없으면 []를 사용하세요.';
  }
  function click(btn) {
    const mode = btn.dataset.value;
    if (mode === 'question' || mode === 'template') {
      const data = assignmentSamples[mode];
      const link = document.createElement('a');
      link.href = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
      );
      link.download = mode === 'question' ? 'ieum-assignment-input.json' : 'ieum-assignment-answers.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      return;
    }
    const box = $('#assignment-text');
    if (mode === 'local') {
      const input = spec();
      const proposed = new Map(input.matrix.map(([id, , title, body]) => [id, suggestRoles(title, body)]));
      local = assignmentScore.summarize(proposed, {}, input);
      warning = '';
    } else if (mode === 'clear') {
      serial++;
      local = first = latest = undefined;
      attempts = 0;
      warning = '';
      if (box) box.value = '';
    } else if (mode === 'score' && box) {
      serial++;
      try {
        score(box.value);
        box.value = '';
      } catch {
        failed();
      }
    }
    render();
  }
  async function load(node) {
    const file = node.files?.[0];
    if (!file) return;
    node.value = '';
    const ticket = ++serial;
    try {
      if (file.size > limit) throw new Error('size');
      const body = await file.text();
      if (ticket !== serial || node.isConnected === false) return;
      score(body);
    } catch {
      if (ticket !== serial || node.isConnected === false) return;
      failed();
    }
    render();
  }
  return { panel, click, load };
})();
