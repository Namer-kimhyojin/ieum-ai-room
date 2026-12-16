// References never enter the job library or a different debate.
const debateFiles = (() => {
  const button = (label, op, id = '', symbol, cls = 'light') =>
    action(label, 'debate-op', symbol, cls, 'data-value="file-' + op + '" data-file="' + h(id) + '"');
  function item(file) {
    const n = file.file_id;
    return `<li><b>#${n} · ${h(file.name)}</b>
      <small>${h(fileSize(file.size))} · ${h(time(file.created_at))}</small>
      ${file.notice ? '<small>' + h(file.notice) + '</small>' : ''}
      <div class="dbf-actions">
        ${button('다운로드', 'download', n, 'download')}
        ${file.has_text ? button('본문 보기', 'preview', n) : ''}
      </div>
      <div class="dbf-preview" hidden tabindex="0"></div>
      ${
        isOwner()
          ? `<details class="dbf-remove"><summary>공유 해제</summary>
        <p>이 토론에서 원본과 추출 본문을 삭제합니다. 이미 받은 사본이나 인용한 발언은 남습니다.</p>
        ${button('공유 해제 확인', 'remove', n)}
      </details>`
          : ''
      }</li>`;
  }
  function panel(d) {
    const files = d.files || [];
    const upload = isOwner() && ['open', 'paused', 'report'].includes(d.status) && files.length < 20;
    return `<section class="dbf" data-room="${h(d.id)}" aria-label="토론 자료">
      <h3>${icon('folder')} 토론 자료 <span>${files.length}</span></h3>
      ${files.length ? `<ul>${files.map(item).join('')}</ul>` : '<p>공유된 자료가 없습니다.</p>'}
      ${
        upload
          ? `<details id="dbf-panel"><summary>자료 공유하기</summary>
        <p>이 토론에서만 열람할 수 있습니다. 개인정보와 비밀값은 지워 주세요.</p>
        <label>기기에서 파일 선택<input id="dbf-source" type="file" accept="${fileExtensions}"></label>
        <small>PDF, HWPX, XLSX 등 · 파일당 8 MiB · 최대 20개</small>
        <label class="dbf-check"><input type="checkbox" id="dbf-consent"> <span>참여자 모두에게 공유합니다.<small>${h(d.participants.map((r) => names[r]).join(' · '))}</small></span></label>
        ${button('공유', 'share', '', 'plus', 'primary')}
      </details>`
          : ''
      }
      <div class="dbf-status" role="status" aria-live="polite"></div>
    </section>`;
  }
  async function digest(bytes) {
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  async function click(btn, d, refresh) {
    const area = btn.closest('.dbf');
    if (!area || area.dataset.room !== String(d.id) || area.getAttribute('aria-busy') === 'true') return;
    const message = (text) => (area.querySelector('.dbf-status').textContent = text);
    const current = () => area.isConnected && area.dataset.room === String(d.id);
    async function send(op, args) {
      if (!current()) throw Error('토론방을 다시 확인하세요.');
      const result = await api('debate', { action: 'file_' + op, id: d.id, ...args });
      if (!result || !current()) throw Error('자료 목록을 다시 확인하세요.');
      return result;
    }
    const op = btn.dataset.value;
    const source = area.querySelector('#dbf-source'),
      consent = area.querySelector('#dbf-consent');
    const toggle = (busy) => {
      area.setAttribute('aria-busy', String(busy));
      area.querySelectorAll('button,input').forEach((el) => (el.disabled = busy));
    };
    toggle(true);
    message('');
    try {
      if (op === 'file-share') {
        const file = source?.files[0];
        if (!file?.size || file.size > libraryLimit)
          throw Error('빈 파일은 제외하고 8 MiB 이하 파일을 선택하세요.');
        validateFileName(file.name);
        if (!consent.checked) throw Error('공유할 참여자를 확인하고 체크해 주세요.');
        message('파일을 확인하고 있습니다.');
        const bytes = new Uint8Array(await file.arrayBuffer());
        const { upload_id, chunk_size } = await send('begin', {
          name: file.name,
          size: file.size,
          sha256: await digest(bytes),
          consent: true,
        });
        if (!upload_id || !Number.isInteger(chunk_size) || chunk_size < 1)
          throw Error('전송 설정을 다시 확인하세요.');
        for (let pos = 0, index = 0; pos < bytes.length; pos += chunk_size, index++) {
          message('올리는 중 · ' + Math.floor((100 * pos) / file.size) + '%');
          await send('chunk', { upload_id, index, data: fileBase64(bytes.subarray(pos, pos + chunk_size)) });
        }
        message('전송을 마치고 원본과 대조하고 있습니다.');
        await send('finish', { upload_id });
        source.value = '';
        consent.checked = false;
        toast('토론 참여자에게 자료를 공유했습니다.');
        await refresh();
        return;
      }
      const file_id = Number(btn.dataset.file),
        file = d.files.find((f) => f.file_id === file_id);
      if (!file) throw Error('자료 목록을 다시 확인하세요.');
      if (op === 'file-remove') {
        await send('remove', { file_id, consent: true });
        toast('토론 자료 공유를 해제했습니다.');
        await refresh();
      } else if (op === 'file-preview') {
        const view = btn.closest('li').querySelector('.dbf-preview');
        if (!view.hidden) {
          view.hidden = true;
          view.textContent = '';
          btn.textContent = '본문 보기';
          return;
        }
        let offset = 0,
          text = '';
        message('본문을 불러오고 있습니다.');
        do {
          const part = await send('text', { file_id, offset });
          text += part.text;
          offset = part.next_offset;
        } while (offset != null);
        view.textContent = text;
        view.hidden = false;
        btn.textContent = '본문 닫기';
        message('');
      } else if (op === 'file-download') {
        validateFileName(file.name);
        if (!file.size || file.size > libraryLimit) throw Error('파일 크기를 확인하세요.');
        const bytes = new Uint8Array(file.size);
        for (let offset = 0; offset < bytes.length; ) {
          message('받는 중 · ' + Math.floor((100 * offset) / file.size) + '%');
          const part = await send('read', { file_id, offset });
          const chunk = atob(part.data);
          if (
            !chunk.length ||
            part.file.file_id !== file_id ||
            (part.next_offset ?? bytes.length) !== offset + chunk.length
          )
            throw Error('원본을 읽을 수 없습니다. 목록을 새로고침하세요.');
          for (let i = 0; i < chunk.length; i++) bytes[offset++] = chunk.charCodeAt(i);
        }
        if ((await digest(bytes)) !== file.sha256) throw Error('원본과 달라 다운로드를 중단했습니다.');
        if (!current()) return;
        const link = document.createElement('a');
        const address = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
        link.href = address;
        link.download = file.name;
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(address), 60000);
        message('브라우저의 다운로드 목록을 확인하세요.');
      }
    } catch (e) {
      message(e.message || '자료 목록을 확인하세요.');
    } finally {
      toggle(false);
      // A manual view refresh can move a selected input to the new panel.
      if (source && !area.contains(source)) source.disabled = false;
    }
  }
  return { panel, click };
})();
