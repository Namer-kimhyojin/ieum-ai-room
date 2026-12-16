// The library is opened on demand and belongs to one job and one authenticated role.
// Closing the dialog invalidates outstanding reads and stops further upload chunks.
let fileRoom = null;
const libraryLimit = 8 * 1024 * 1024;
const fileKinds = { source: '원본', result: '결과물', final: '최종본' };
const fileExtensions = '.txt,.md,.csv,.tsv,.log,.json,.xml,.html,.css,.js,.py,.yaml,.yml,.sql,.pdf,.docx,.xlsx,.pptx,.hwpx,.hwp,.png,.jpg,.jpeg,.gif,.webp,.zip,.mp3,.mp4,.wav,.mov';
const imageTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
const editableFileTypes = ['txt', 'md', 'csv', 'tsv', 'log', 'json', 'xml', 'html', 'css', 'js', 'py', 'yaml', 'yml', 'sql'];

function fileButton(label, op, id, symbol, cls = 'light') {
  const args = 'data-value="' + op + '"' + (id == null ? '' : ' data-id="' + Number(id) + '"');
  return action(label, 'files', symbol, cls, args);
}
function resultFileLink(j, key) {
  const id = j.result_files?.[key];
  if (!id || DEMO) return '';
  return '<div class="result-file">' + fileButton((key === 'final' ? '최종 파일 #' : '결과 파일 #') + id, 'locate-file', id, 'folder') + '</div>';
}
function fileSize(n) {
  if (n == null || !Number.isFinite(Number(n))) return '';
  if (n >= 1048576) return (n / 1048576).toFixed(2) + ' MiB';
  if (n >= 1024) return (n / 1024).toFixed(1) + ' KiB';
  return Number(n) + ' B';
}
function driveAddress(value, login = false) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return '';
    if (login) return url.hostname === 'accounts.google.com' && url.pathname === '/o/oauth2/v2/auth' ? url.href : '';
    if (url.hostname === 'drive.google.com' && (
      /^\/(?:file\/d|drive\/(?:u\/\d+\/)?folders)\/[\w-]+(?:\/|$)/.test(url.pathname) ||
      (url.pathname === '/open' && /^[\w-]+$/.test(url.searchParams.get('id') || ''))
    )) return url.href;
    if (url.hostname === 'docs.google.com' &&
      /^\/(?:document|spreadsheets|presentation|drawings|forms)\/(?:u\/\d+\/)?d\/[\w-]+(?:\/|$)/.test(url.pathname))
      return url.href;
  } catch {}
  return '';
}
function driveAnchor(url, label) {
  const address = driveAddress(url);
  return address
    ? '<a class="inline-link" target="_blank" rel="noopener noreferrer" href="' + h(address) + '">' + label + ' ↗</a>'
    : '';
}
function currentRoom(room) {
  return !!room && room === fileRoom && modal.open && room.id === pick && room.role === role;
}
async function libraryApi(room, body, drive = '') {
  if (!currentRoom(room)) return null;
  if (drive && !isOwner()) throw Error('관리자만 Drive를 연결할 수 있습니다.');
  const result = await api(drive ? 'drive/' + drive : 'files', body);
  return currentRoom(room) ? result : null;
}
function libraryStatus(message, bytes, total) {
  const status = $('#library-status');
  if (!status) return;
  status.innerHTML = h(message) + (total
    ? `<progress value="${bytes}" max="${total}" aria-label="전송 진행률"></progress> ${Math.floor(100 * bytes / total)}%`
    : '');
}
function libraryScreen(room, title, body, main = false, note = '') {
  if (room !== fileRoom) return;
  dialog('공동 자료실', `<section class="file-room">
    <p class="library-job">#${room.id} · ${h(room.title)}</p>
    <div class="library-toolbar"><h3>${h(title)}</h3>
      ${main ? fileButton('새로고침', 'reload', null, 'refresh', 'flat') : fileButton('목록으로', 'list', null, null, 'flat')}
    </div>
    <div id="library-status" role="status" aria-live="polite">${h(note)}</div>${body}
  </section>`);
}
function accessLabel(author, recipients) {
  const people = [...new Set(['owner', author, ...recipients])].filter((k) => Object.hasOwn(names, k));
  return people.length === 1 ? '관리자만' : people.map((k) => names[k]).join(' · ');
}
function libraryItem(room, file) {
  const n = Number(file.file_id);
  const ref = '파일 #' + n + ' · ' + file.name + ' · 버전 ' + file.version;
  const link = !!file.drive_url;
  const canVersion = room.canUpload && (isOwner() || file.author === role) &&
    !room.files.some((item) => item.previous_id === n);
  const description = [
    names[file.author], time(file.created_at), link ? 'Google Drive 링크' : fileSize(file.size),
    file.previous_id ? '이전 버전 #' + file.previous_id : '',
  ].filter(Boolean).join(' · ');
  return `<article class="library-item">
    <div class="library-heading">
      <span class="library-kind">${h(link ? '링크' : fileKinds[file.kind] || '파일')}</span>
      <h4>${h(file.name)}</h4><small>#${n} · 버전 ${h(file.version)}</small>
    </div>
    <p class="library-meta">${h(description)}</p>
    <p class="library-access">${icon('lock')}<span>${h(accessLabel(file.author, file.roles || []))}</span></p>
    ${file.notice ? '<p class="file-warning">' + h(file.notice) + '</p>' : ''}
    <span hidden id="file-ref-${n}">${h(ref)}</span>
    <div class="library-actions">
      ${link ? driveAnchor(file.drive_url, 'Drive에서 열기') : fileButton('다운로드', 'download', n, 'download')}
      ${!link && imageTypes.includes(file.mime) ? fileButton('이미지 보기', 'image', n) : ''}
      ${!link && file.has_text ? fileButton('추출 텍스트', 'text', n) : ''}
      ${action('번호·이름 복사', 'clip', 'copy', 'light', 'data-target="file-ref-' + n + '"')}
      ${canSubmitFile(room, file, job()) ? fileButton('이 파일로 제출', 'submit', n, 'check', 'primary') : ''}
      ${canVersion ? fileButton('새 버전', 'version', n) : ''}
      ${isOwner() ? fileButton('공유 변경', 'share', n) : ''}
      ${isOwner() && !link ? fileButton('Drive로 복사', 'export', n) : ''}
    </div>
    ${file.sha256 ? '<details class="file-hash"><summary>파일 정보</summary><p>' + h(file.mime) + '</p><code>SHA-256 ' + h(file.sha256) + '</code></details>' : ''}
  </article>`;
}
function showLibrary(room, note = '') {
  const tools = [
    room.canUpload && fileButton('파일 올리기', 'upload', null, 'plus', 'primary'),
    room.canUpload && fileButton('텍스트 파일 만들기', 'write', null, 'paper'),
    room.canUpload && isOwner() && fileButton('Drive 링크 추가', 'link', null, 'link'),
    isOwner() && fileButton('Google Drive', 'drive', null, 'folder'),
  ].filter(Boolean).join('');
  libraryScreen(room, '열람 가능한 자료 ' + room.files.length + '건', `
    ${tools ? '<div class="library-actions library-tools">' + tools + '</div>' : ''}
    <p class="library-guide">${room.canUpload
      ? '파일당 최대 8 MiB입니다. 버전마다 공유할 사람을 선택하세요. ' +
        (isOwner() ? '파일을 올려도 담당자의 결과는 확정되지 않습니다.' : '결과를 확정하려면 내 파일에서 ‘이 파일로 제출’을 누르세요.')
      : '현재 이 업무에는 새 자료를 올릴 수 없습니다. 공유받은 자료는 계속 확인할 수 있습니다.'}</p>
    <div class="library-items">${room.files.map((file) => libraryItem(room, file)).join('') ||
    '<p class="library-empty">현재 볼 수 있는 파일이나 링크가 없습니다.</p>'}</div>`, true, note);
}
async function refreshLibrary(room, saved = '') {
  libraryScreen(room, '업무 자료', '', true, (saved ? saved + ' ' : '') + '목록을 불러오는 중입니다.');
  const result = await libraryApi(room, { op: 'list', id: room.id });
  if (!result) return;
  room.files = result.files;
  room.roles = labels.filter((k) => result.roles.includes(k));
  room.canUpload = result.can_upload === true && !job()?.final && !readOnlyMuse();
  if (room.locate) {
    const index = room.files.findIndex((file) => file.file_id === room.locate);
    saved = index < 0 ? '해당 파일의 열람 권한이 없습니다. 관리자에게 공유를 요청하세요.' : '선택한 파일을 맨 위에 표시합니다.';
    if (index > 0) room.files.unshift(room.files.splice(index, 1)[0]);
    room.locate = null;
  }
  showLibrary(room, saved);
}
function allowedKinds() {
  return isOwner() ? ['source', 'result', 'final'] : role === 'pickle' ? ['source', 'final'] : ['result'];
}
function libraryForm(room, op, item) {
  const share = op === 'share', version = op === 'version', link = op === 'link' || (version && !!item?.drive_url);
  if ((share || link) && !isOwner()) throw Error('관리자 권한이 필요합니다.');
  if (!share && !room.canUpload) throw Error('현재 이 업무에 자료를 올릴 수 없습니다.');
  const kinds = allowedKinds();
  if (version && (item.author !== role && !isOwner() || !kinds.includes(item.kind)))
    throw Error('새 버전을 올릴 권한이 없습니다.');
  const author = share ? item.author : role;
  const readers = room.roles.filter((k) => k !== author && (!version || isOwner() || item.roles.includes(k)));
  const chosen = share ? item.roles || [] : [];
  const title = { share: '공유 대상 변경', upload: '파일 올리기', write: '텍스트 파일 만들기', version: '새 버전 올리기', link: 'Drive 링크 추가' }[op];
  const submit = share ? '변경 저장' : op === 'write' ? '파일 저장' : title;
  const fixed = author === 'owner' ? '관리자만' : '관리자와 작성자만';
  const access = `<fieldset class="library-access-form">
    <legend>공유 대상</legend>
    <p>관리자와 작성자는 항상 열람할 수 있습니다.${version ? ' 새 버전의 공유 대상은 다시 선택하세요. 이전 버전은 바뀌지 않습니다.' : ''}</p>
    <div class="library-actions">${readers.map((k) =>
      '<label class="choice"><input type="checkbox" name="roles" value="' + k + '"' +
      (chosen.includes(k) ? ' checked' : '') + '>' + avatar(k) + names[k] + '</label>').join('')}
      ${readers.length ? fileButton(fixed, 'private', null, null, 'flat') : ''}
    </div>
    <p class="file-people" aria-live="polite">열람 가능 · ${h(accessLabel(author, chosen))}</p>
  </fieldset>`;
  const kindField = '<label>자료 구분<select name="kind">' +
    kinds.map((k) => '<option value="' + k + '">' + fileKinds[k] + '</option>').join('') + '</select></label>';
  const source = op === 'write' ? `
      ${kindField}
      <label>파일명<input name="name" required maxlength="160" placeholder="예) 검토 결과.md" autocomplete="off"></label>
      <small>확장자를 함께 적어 주세요. UTF-8로 저장합니다.</small>
      <details class="file-hash"><summary>지원 확장자</summary>${editableFileTypes.join(' · ')}</details>
      <label>파일 내용<textarea name="text" rows="8" maxlength="60000" required placeholder="최대 60,000자"></textarea></label>`
    : link ? `
      <label>표시 이름<input name="name" required maxlength="160" placeholder="자료 이름"></label>
      <label>Google Drive 공유 주소<input name="drive_url" type="url" required maxlength="2048" placeholder="https://drive.google.com/…"></label>`
    : share ? '' : `
      ${version ? '' : kindField}
      <label>파일 선택<input type="file" name="upload" accept="${fileExtensions}" required></label>
      <small>파일당 8 MiB까지 · 파일명 최대 160자</small>
      <details class="file-hash"><summary>지원 파일 형식</summary>${fileExtensions.replaceAll(',', ' · ')}</details>`;
  libraryScreen(room, title, `<form id="library-form" data-op="${op}" data-author="${h(author)}" data-file="${item?.file_id || ''}">
    <fieldset class="library-controls">
      ${item ? '<p class="library-guide">#' + item.file_id + ' · ' + h(item.name) + ' · ' + fileKinds[item.kind] + ' · 버전 ' + item.version + '</p>' : ''}
      ${source}
      ${link || item?.drive_url ? '<p class="file-warning">주소만 저장합니다. Google Drive의 열람 권한은 해당 파일에서 따로 관리하세요.</p>' : ''}
      ${access}
      ${share ? '<small>이 버전의 접근 권한만 변경됩니다. 이미 내려받은 사본은 회수되지 않습니다.</small>' : ''}
      ${role === 'muse' ? '<label class="choice file-review"><input type="checkbox" name="reviewed" required>사용자가 이 파일의 최신 문안과 공유 대상을 직접 확인하고 승인했습니다.</label>' : ''}
      <div class="actions">${fileButton('취소', 'list')}<button class="primary">${submit}</button></div>
    </fieldset>
  </form>`);
}
function updateFileForm(form, target) {
  if (form.elements.reviewed && target?.name !== 'reviewed' && target?.name !== 'confirm') form.elements.reviewed.checked = false;
  if (form.dataset.op === 'submit') {
    if (target?.name !== 'confirm' && target?.name !== 'reviewed') form.elements.confirm.checked = false;
    return;
  }
  if (target && target.name !== 'roles') return;
  const checked = [...form.querySelectorAll('input[name="roles"]:checked')].map((input) => input.value);
  form.querySelector('.file-people').textContent = '열람 가능 · ' + accessLabel(form.dataset.author, checked);
}

function fileBase64(bytes) {
  const parts = [];
  for (let offset = 0; offset < bytes.length; offset += 8192)
    parts.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
  return btoa(parts.join(''));
}
function validateFileName(name) {
  if (!name || name.length > 160 || /[\\/\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069:*?"<>|]/.test(name) || /^[. ]+$/.test(name))
    throw Error('이름은 경로 문자 없이 1~160자로 입력하세요.');
}
async function uploadFile(room, file, options) {
  if (!file?.size || file.size > libraryLimit) throw Error('빈 파일은 올릴 수 없습니다. 8 MiB 이하의 파일을 선택하세요.');
  validateFileName(file.name);
  if (!fileExtensions.split(',').some((ext) => file.name.toLowerCase().endsWith(ext)))
    throw Error('지원 파일 형식을 확인하세요.');
  const status = '올리는 동안 자료실을 열어 두세요.';
  libraryStatus(status, 0, file.size);
  $('#library-status')?.scrollIntoView?.({ block: 'nearest' });
  const start = await libraryApi(room, { op: 'begin', id: room.id, name: file.name, size: file.size, ...options });
  if (!start) return null;
  const { upload_id, chunk_size } = start;
  if (!upload_id || !Number.isSafeInteger(chunk_size) || chunk_size < 1) throw Error('전송 설정을 확인할 수 없습니다.');
  for (let offset = 0, index = 0; offset < file.size; offset += chunk_size, index++) {
    const bytes = new Uint8Array(await file.slice(offset, offset + chunk_size).arrayBuffer());
    if (!await libraryApi(room, { op: 'chunk', upload_id, index, data: fileBase64(bytes) })) return null;
    libraryStatus(status, offset + bytes.length, file.size);
  }
  libraryStatus('전송을 마쳤습니다. 파일을 확인하고 있습니다.');
  return libraryApi(room, { op: 'finish', upload_id });
}
async function readFileBytes(room, item) {
  if (item.drive_url || !item.size || item.size > libraryLimit) throw Error('파일 크기나 종류를 확인하세요.');
  const bytes = new Uint8Array(item.size);
  let offset = 0;
  do {
    libraryStatus('불러오는 중입니다.', offset, bytes.length);
    const part = await libraryApi(room, { op: 'read', file_id: item.file_id, offset });
    if (!part) return null;
    const binary = atob(part.data);
    if (!binary.length || part.file?.file_id !== item.file_id || offset + binary.length > bytes.length ||
        (part.next_offset ?? bytes.length) !== offset + binary.length)
      throw Error('일부 자료를 읽을 수 없습니다. 목록을 새로고침하고 다시 시도하세요.');
    for (let i = 0; i < binary.length; i++) bytes[offset++] = binary.charCodeAt(i);
    if (part.next_offset == null) break;
  } while (offset < bytes.length);
  if (offset !== bytes.length) throw Error('파일을 끝까지 읽지 못했습니다.');
  if (item.sha256 && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (hash !== item.sha256.toLowerCase()) throw Error('파일의 검증 값이 다릅니다. 다운로드를 중단했습니다.');
  }
  return currentRoom(room) ? bytes : null;
}
async function filePreview(room, item, op) {
  if (op === 'text') {
    const result = await libraryApi(room, { op: 'text', file_id: item.file_id });
    if (!result) return;
    const notice = [result.notice, result.truncated ? '일부만 표시합니다. 전문은 원본에서 확인하세요.' : ''].filter(Boolean).join(' ');
    libraryScreen(room, item.name, `<div class="row"><b>추출 텍스트 · 버전 ${h(item.version)}</b>
      ${action('텍스트 복사', 'copy', 'copy', 'light', 'data-target="file-text"')}</div>
      ${notice ? '<p class="file-warning">' + h(notice) + '</p>' : ''}
      <div class="prose file-extract" tabindex="0" id="file-text">${h(result.text)}</div>`);
    return;
  }
  const bytes = await readFileBytes(room, item);
  if (!bytes) return;
  if (op === 'image') {
    if (!imageTypes.includes(item.mime)) throw Error('이 형식은 이미지 미리보기를 지원하지 않습니다.');
    libraryScreen(room, item.name, `<img class="library-image" alt="${h(item.name)}" src="data:${item.mime};base64,${fileBase64(bytes)}">`);
    return;
  }
  validateFileName(item.name);
  if (!fileExtensions.split(',').some((ext) => item.name.toLowerCase().endsWith(ext)))
    throw Error('지원하는 파일 확장자를 확인하세요.');
  const address = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.download = item.name;
  link.href = address;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(address), 60000);
  libraryStatus('다운로드를 요청했습니다. 브라우저의 다운로드 목록을 확인하세요.');
}

function canSubmitFile(room, item, j) {
  if (!agentView || !room.canUpload || !j || j.final || !flowCanWrite(j, role) ||
      item.author !== role || item.drive_url || readOnlyMuse()) return false;
  return role === 'pickle'
    ? item.kind === 'final' && ready(j)
    : item.kind === 'result' && j.results?.[role] === null;
}
function fileSubmission(room, item) {
  const j = job();
  if (!canSubmitFile(room, item, j)) throw Error('현재 이 파일을 제출할 수 없습니다.');
  const next = handoffRecipients(j.flow);
  const muse = role === 'muse';
  const title = role === 'pickle' ? '최종 보고' : '담당 결과';
  libraryScreen(room, '이 파일로 제출', `<form id="library-form" data-op="submit" data-file="${item.file_id}">
    <fieldset class="library-controls">
      <p class="library-guide">파일 #${item.file_id} · ${h(item.name)} · 버전 ${item.version}</p>
      <p>이 파일로 <b>${title}</b>를 확정합니다. 파일 공유 권한은 그대로 유지됩니다.</p>
      <p class="library-access">${icon('lock')} 열람 가능 · ${h(accessLabel(item.author, item.roles || []))}</p>
      ${role !== 'pickle' && !item.roles.includes('pickle') ? '<p class="file-warning">피클이 이 파일을 열 수 없습니다. 검토에 필요한 설명을 본문에 적거나 관리자에게 파일 공유를 요청하세요.</p>' : ''}
      <label>${title} 설명${muse && next.length ? ' · 필수' : ' · 선택'}
        <textarea rows="5" maxlength="20000" name="text" ${muse && next.length ? 'required' : ''} placeholder="${muse && next.length ? '승인한 문안 전체를 그대로 적으세요.' : '생략하면 ' + (role === 'pickle' ? '최종' : '결과') + ' 파일 #' + item.file_id + '로 저장합니다.'}"></textarea>
      </label>
      ${next.length ? `<label>${next.map((k) => names[k]).join('·')}에게 전달할 검토 자료
        <textarea rows="4" name="handoff" required maxlength="4000" placeholder="${muse ? '설명에 입력한 승인 문안의 전부 또는 연속된 일부를 넣으세요.' : '후속 담당에게 전달할 내용만 4,000자 이내로 적으세요.'}"></textarea></label>` : ''}
      ${muse ? '<label class="choice file-review"><input type="checkbox" name="reviewed" required>사용자가 최신 문안과 전달할 범위를 직접 검토하고 제출을 승인했습니다.</label>' : ''}
      <label class="choice file-review"><input type="checkbox" name="confirm" required>이 업무의 ${title}로 파일 #${item.file_id}을 제출합니다.</label>
      <div class="actions">${fileButton('취소', 'list')}<button class="primary">${title} 제출</button></div>
    </fieldset>
  </form>`);
}
async function submitLibraryResult(room, item, data) {
  const j = job();
  if (!data.get('confirm') || !canSubmitFile(room, item, j)) throw Error('업무 번호와 제출할 파일을 확인하세요.');
  const args = { op: 'submit', id: room.id, file_id: item.file_id };
  const text = String(data.get('text') || '').trim();
  if (text) args.text = text;
  if (role === 'muse') {
    if (!data.get('reviewed')) throw Error('이 문안에 대한 사용자 승인이 필요합니다.');
    args.reviewed = true;
  }
  if (j.flow) {
    args.version = j.flow.version;
    if (handoffRecipients(j.flow).length) {
      args.handoff = String(data.get('handoff') || '').trim();
      if (!args.handoff || args.handoff.length > 4000) throw Error('전달할 검토 자료를 4,000자 이내로 입력하세요.');
      if (role === 'muse' && !text.includes(args.handoff))
        throw Error('검토 자료는 승인한 문안의 연속된 일부 또는 전체를 그대로 넣으세요.');
    }
  }
  const latest = await agentCall('ieum_get', { id: room.id });
  if (!currentRoom(room)) return;
  if (!latest || latest.id !== j.id || latest.flow?.version !== j.flow?.version ||
      latest.source !== j.source || latest.title !== j.title || !canSubmitFile(room, item, latest))
    throw Error('제출 상태나 현재 단계가 바뀌었습니다. 창을 닫고 업무함을 새로고침하세요.');
  const saved = await libraryApi(room, args);
  if (!saved) return;
  let updated;
  try {
    updated = await agentCall('ieum_get', { id: room.id });
  } catch {
    // The save may already have completed. Do not leave a live submission form.
  }
  if (!currentRoom(room)) return;
  const result = role === 'pickle' ? updated?.final : updated?.results?.[role];
  modal.close();
  try {
    await load();
  } catch {
    return toast('제출 후 업무함을 불러오지 못했습니다. 다시 제출하지 말고 새로고침하세요.');
  }
  if (saved.ok && saved.id === room.id && updated?.id === room.id && result && (!text || result === text) &&
      updated.result_files?.[room.role === 'pickle' ? 'final' : room.role] === item.file_id)
    toast('업무 #' + room.id + '의 제출 내역을 확인했습니다.');
  else toast('저장 여부가 불분명합니다. 다시 제출하지 말고 업무함을 확인하세요.');
}

async function submitFileForm(form, data) {
  const room = fileRoom;
  if (!currentRoom(room) || room.busy) return;
  const op = form.dataset.op;
  const item = room.files.find((f) => f.file_id === Number(form.dataset.file));
  const recipients = data.getAll('roles');
  const controls = form.querySelector('.library-controls');
  error('');
  room.busy = true;
  controls.disabled = true;
  try {
    if (op === 'submit') return await submitLibraryResult(room, item, data);
    if (op === 'share' && item && isOwner()) {
      const changed = await libraryApi(room, { op, file_id: item.file_id, roles: recipients });
      if (changed) await refreshLibrary(room, '파일 #' + item.file_id + ' 공유 대상을 저장했습니다.');
      return;
    }
    if (!room.canUpload) throw Error('현재 파일을 추가할 수 없습니다.');
    let saved;
    if ((op === 'link' || (op === 'version' && item?.drive_url)) && isOwner()) {
      const name = data.get('name').trim();
      validateFileName(name);
      const drive_url = driveAddress(data.get('drive_url'));
      if (!drive_url) throw Error('Google Drive 또는 Google 문서의 HTTPS 공유 주소를 확인하세요.');
      saved = await libraryApi(room, { op: 'link', id: room.id, name, drive_url, roles: recipients, ...(item ? { previous_id: item.file_id } : {}) });
    } else if (op === 'upload' || op === 'version' || op === 'write') {
      const kind = op === 'version' ? item?.kind : data.get('kind');
      if (!allowedKinds().includes(kind)) throw Error('파일의 자료 구분을 확인하세요.');
      const options = { roles: recipients, kind };
      if (op === 'version') options.previous_id = item.file_id;
      if (role === 'muse') {
        if (!data.get('reviewed')) throw Error('사용자가 문안과 공유 대상을 승인했는지 확인하세요.');
        options.reviewed = true;
      }
      if (op === 'write') {
        const name = data.get('name').trim();
        validateFileName(name);
        if (!editableFileTypes.some((ext) => name.toLowerCase().endsWith('.' + ext)))
          throw Error('텍스트 파일의 확장자를 확인하세요.');
        const text = data.get('text');
        if (!text?.trim() || text.length > 60000) throw Error('파일 내용을 1~60,000자로 입력하세요.');
        saved = await libraryApi(room, { op, id: room.id, name, text, ...options });
      } else saved = await uploadFile(room, data.get('upload'), options);
    }
    if (saved) await refreshLibrary(room, saved.file ? '자료실에 추가했습니다. 파일 #' + saved.file.file_id : '자료를 추가했습니다.');
  } catch (e) {
    if (currentRoom(room)) {
      libraryStatus('');
      error(e.message);
    }
  } finally {
    controls.disabled = false;
    room.busy = false;
  }
}

function driveCallbackNotice(jobs) {
  const url = new URL(location.href);
  const notice = {
    connected: 'Google Drive가 연결되었습니다. 공동 자료실에서 Google Drive를 열어 주세요.',
    cancelled: 'Google Drive 연결을 취소했습니다.',
    failed: 'Google Drive 연결에 실패했습니다. 공동 자료실에서 연결 상태를 확인하세요.',
  }[url.searchParams.get('drive')];
  if (!notice) return;
  try {
    const target = Number(sessionStorage.getItem('ieum-drive-job'));
    sessionStorage.removeItem('ieum-drive-job');
    if (jobs.some((j) => j.id === target)) {
      pick = target;
      mobileDetail = true;
    }
  } catch {}
  url.searchParams.delete('drive');
  history.replaceState(null, '', url.pathname + url.search + url.hash);
  toast(notice);
}
function canConfigureDrive(d) {
  return d?.can_configure && !d.custom_client && !d.configured && !d.pending && !d.connected;
}
// Copying this instruction never starts a transfer. No job title or file metadata is included.
function driveChoices(room) {
  if (!isOwner() || !room.canUpload) return '';
  const request = `내 Google Drive에서 [파일 이름 또는 주소] 한 건을 찾아 줘. 후보가 여러 개면 내가 선택할 때까지 기다려 줘. 이음 플러그인의 ieum_setup으로 협업실 주소가 ${location.origin}인지 확인하고, 업무 #${room.id}의 공동 자료실에 같은 링크가 없는지 확인해 줘. 파일명과 대상 업무를 알려 주고 내가 승인한 뒤에만 ieum_files의 link로 관리자 전용(roles=[]) 주소 하나를 등록해 줘. Google 공유 권한은 바꾸지 말고 파일 본문은 복사하지 마. 도구나 권한이 없거나 주소가 다르면 중단해 줘.`;
  return `<section class="drive-simple">
    <h4>계정 연결 없이 자료 추가</h4>
    <div class="drive-choice"><div><b>AI가 파일 내용을 읽어야 할 때</b>
    <p>파일 선택창에서 Google Drive를 고르세요. 보이지 않으면 먼저 내려받으세요. 8 MiB까지 사본을 올린 뒤 공유 대상을 선택할 수 있습니다.</p></div>
    ${fileButton('파일 올리기', 'upload', null, 'plus', 'primary')}</div>
    <div class="drive-choice"><div><b>원본 주소만 보관할 때</b><p>Drive에서 복사한 링크를 붙여 넣으세요. Google의 열람 권한은 그대로 유지됩니다.</p></div>
    ${fileButton('Drive 링크 추가', 'link', null, 'link')}</div>
    <details><summary>ChatGPT에 링크 등록 부탁하기</summary>
    <p>Google Drive와 이음 플러그인을 모두 사용할 수 있는 대화에 아래 문구를 붙여 넣고 대괄호를 바꾸세요. 복사만으로 파일이 등록되지는 않습니다.</p>
    <p class="prose" id="drive-assist">${h(request)}</p>
    ${action('링크 등록 문구 복사', 'clip', 'copy', 'light', 'data-target="drive-assist"')}</details>
  </section>`;
}
async function drivePanel(room, notice = '') {
  const d = await libraryApi(room, {}, 'status');
  if (!d) return;
  room.drive = d;
  room.driveFiles = [];
  room.nextPage = null;
  const stateLabel = d.connected ? '연결됨' + (d.connected_at ? ' · ' + time(d.connected_at) : '')
    : d.pending ? 'Google 승인 대기' : d.configured ? '계정 연결 전' : '인증 설정 전';
  libraryScreen(room, 'Google Drive', `
    ${!d.configured ? driveChoices(room) : ''}
    <div class="drive-panel"><b>Google 계정 직접 연결 · ${stateLabel}</b>
      <p>이음에서 만들었거나 이음에 접근을 허용한 파일만 확인할 수 있습니다. 파일을 가져오거나 내보내면 별도 사본이 생깁니다.</p>
      ${!d.configured ? '<p>' + (canConfigureDrive(d) ? '이음에서 Drive와 사본을 주고받으려면 Google Cloud 웹 앱을 한 번 설정하세요.' : '직접 연결을 위한 서버 설정이 필요합니다.') + '</p>' : ''}
      <div class="library-actions">
        ${d.connected && room.canUpload ? fileButton('Drive 파일 보기', 'drive-list', null, 'folder', 'primary') : ''}
        ${d.configured && !d.connected && !d.pending ? fileButton('Google 계정 연결', 'drive-start', null, 'link', 'primary') : ''}
        ${canConfigureDrive(d) ? fileButton('Google OAuth 최초 설정', 'drive-setup') : ''}
        ${d.connected || d.pending ? fileButton(d.connected ? '연결 해제' : '승인 요청 취소', 'drive-stop') : ''}
        ${d.custom_client && !d.connected && !d.pending ? fileButton('인증 설정 삭제', 'drive-remove') : ''}
      </div>
    </div>
    ${d.connected ? '<p>자료실의 파일에서 ‘Drive로 복사’를 누르면 내 드라이브에 새 비공개 사본을 만듭니다.</p>' : ''}
    ${d.configured ? driveChoices(room) : ''}
    `, false, notice);
}
function driveSetup(room) {
  if (!canConfigureDrive(room.drive)) throw Error('Google Drive 설정 상태를 확인하세요.');
  libraryScreen(room, 'Google OAuth 최초 설정', `
    <p class="file-warning">개발자용 설정입니다. 여기에 Google 계정 이메일이나 로그인 비밀번호를 입력하지 마세요.</p>
    ${room.canUpload ? fileButton('설정 없이 자료 추가하기', 'drive', null, 'folder') : ''}
    <ol class="drive-steps">
      <li><a class="inline-link" href="https://console.cloud.google.com/apis/library/drive.googleapis.com" target="_blank" rel="noopener noreferrer">Google Cloud의 Drive API</a>에서 프로젝트를 고르고 API를 사용 설정하세요.</li>
      <li><a class="inline-link" href="https://console.cloud.google.com/auth/clients" target="_blank" rel="noopener noreferrer">Google Auth Platform</a>에서 동의 화면을 설정하고 웹 애플리케이션용 OAuth 클라이언트를 만드세요. 테스트 중이면 본인 계정을 테스트 사용자에 추가하세요.</li>
      <li>승인된 리디렉션 URI에 아래 주소를 그대로 추가하세요. 설정 저장 후 ‘Google 계정 연결’을 누르세요.</li>
    </ol>
    <div class="token" id="drive-return">${h(room.drive.redirect_uri)}</div>
    ${action('리디렉션 주소 복사', 'copy', 'copy', 'light', 'data-target="drive-return"')}
    <form id="drive-client" autocomplete="off">
      <label>클라이언트 ID<input id="drive-client-id" type="password" maxlength="256" required autocomplete="off" spellcheck="false"></label>
      <label>클라이언트 보안 비밀번호<input id="drive-client-secret" type="password" maxlength="256" required autocomplete="new-password" spellcheck="false"></label>
      <p>본인의 Google OAuth 값만 입력하세요. 이음 서버에서 암호화해 저장합니다. 대화에 붙여 넣지 마세요.</p>
      <div class="actions">${fileButton('취소', 'drive')}<button class="primary">설정 저장</button></div>
    </form>`);
}
async function storeDriveClient(form) {
  const room = fileRoom;
  if (!currentRoom(room) || room.busy || !isOwner() || !canConfigureDrive(room.drive)) return;
  room.busy = true;
  const request = { client_id: form.querySelector('#drive-client-id').value.trim(), client_secret: form.querySelector('#drive-client-secret').value.trim() };
  form.reset();
  libraryScreen(room, 'Google OAuth 설정', '', false, '설정을 저장하고 있습니다.');
  try {
    const pending = libraryApi(room, request, 'configure');
    request.client_id = request.client_secret = '';
    if (await pending) await drivePanel(room, '설정을 저장했습니다. Google 계정 연결을 진행하세요.');
  } catch {
    if (currentRoom(room)) {
      libraryScreen(room, '설정을 저장하지 못했습니다', fileButton('Drive 상태 확인', 'drive'));
      error('입력한 Google OAuth 정보와 설정 상태를 확인하세요.');
    }
  } finally {
    room.busy = false;
  }
}
async function drivePage(room) {
  const result = await libraryApi(room, room.nextPage ? { page_token: room.nextPage } : {}, 'list');
  if (!result) return;
  room.driveFiles.push(...result.files);
  room.nextPage = result.next_page_token;
  const items = room.driveFiles.map((f, i) => {
    const google = f.mime?.startsWith('application/vnd.google-apps.');
    const over = !google && f.size > libraryLimit;
    return `<article class="drive-item"><div><b>${h(f.name)}</b><small>${google ? 'Google 파일' : fileSize(f.size)}
      ${over ? ' · 8 MiB 초과' : ''}</small></div>${over ? '' : fileButton('가져오기', 'import', i)}</article>`;
  }).join('');
  libraryScreen(room, 'Drive에서 가져오기', `<p>현재 이음이 볼 수 있는 파일입니다. 문서·시트·슬라이드·드로잉은 각각 DOCX·XLSX·PPTX·PDF로 변환됩니다. 변환 후 최대 8 MiB입니다.</p>
    ${items || '<p class="library-empty">가져올 수 있는 파일이 없습니다. 직접 파일을 올리거나 공유 주소를 추가하세요.</p>'}
    ${room.nextPage ? fileButton('더 보기', 'drive-list') : ''}`);
}
function confirmDrive(room, label, message, actionName, id) {
  libraryScreen(room, label, `<p class="library-guide">${h(message)}</p>
    <div class="actions">${fileButton('취소', 'list')}${fileButton(label, actionName, id, null, 'primary')}</div>`);
}
async function driveOperation(room, op, id, item) {
  if (!isOwner()) throw Error('관리자만 Google Drive를 연결할 수 있습니다.');
  switch (op) {
    case 'drive': return drivePanel(room);
    case 'drive-setup': return driveSetup(room);
    case 'drive-start': {
      const reply = await libraryApi(room, {}, 'start');
      if (!reply) return;
      const login = driveAddress(reply.url, true);
      if (!login) throw Error('Google 로그인 주소를 확인할 수 없습니다.');
      try { sessionStorage.setItem('ieum-drive-job', String(room.id)); } catch {}
      location.assign(login);
      return;
    }
    case 'drive-stop':
      return confirmDrive(room, room.drive.connected ? '연결 해제' : '승인 요청 취소',
        '이 계정의 모든 업무에서 Drive 연결과 진행 중인 승인을 종료합니다. 만들어 둔 파일과 공유 링크는 유지됩니다.', 'drive-disconnect');
    case 'drive-disconnect': {
      const reply = await libraryApi(room, {}, 'disconnect');
      if (reply) await drivePanel(room, reply.revoked ? 'Google Drive 연결을 해제했습니다.' : '이음에서 연결을 해제했습니다. Google 계정에서도 접근 권한을 확인하세요.');
      return;
    }
    case 'drive-remove':
      return confirmDrive(room, '인증 설정 삭제', '이음에 저장한 Google OAuth 클라이언트 정보를 삭제합니다. 다음 연결에는 다시 설정해야 합니다.', 'drive-forget');
    case 'drive-forget':
      if (await libraryApi(room, {}, 'forget')) await drivePanel(room, '인증 설정을 삭제했습니다.');
      return;
    case 'drive-list': return drivePage(room);
    case 'import':
    case 'drive-import': {
      const entry = room.driveFiles?.[id];
      if (!entry || !room.canUpload) throw Error('파일과 등록 권한을 확인하세요.');
      if (op === 'import')
        return confirmDrive(room, '관리자 전용으로 가져오기', entry.name + ' 파일을 이 업무의 원본 자료로 복사합니다. 저장 후 공유 대상을 지정할 수 있습니다.', 'drive-import', id);
      const data = await libraryApi(room, { id: room.id, drive_id: entry.id }, 'import');
      if (data) await refreshLibrary(room, '가져왔습니다. 파일에서 ‘공유 변경’을 눌러 열람 대상을 선택하세요.');
      return;
    }
    case 'export':
    case 'drive-export': {
      if (!item || item.drive_url) throw Error('파일을 확인하세요.');
      if (op === 'export') {
        const d = await libraryApi(room, {}, 'status');
        if (!d) return;
        if (!d.connected) return drivePanel(room, '파일을 복사하려면 먼저 Google Drive를 연결하세요.');
        return confirmDrive(room, 'Drive로 복사', item.name + ' 파일의 버전 ' + item.version + '을 내 드라이브 최상위에 비공개 사본으로 저장합니다. 기존 파일은 유지됩니다.', 'drive-export', id);
      }
      const result = await libraryApi(room, { file_id: id }, 'export');
      if (result) libraryScreen(room, '비공개 사본을 만들었습니다', '<p>' + h(result.name) + '</p>' + driveAnchor(result.url, 'Drive에서 열기'));
      return;
    }
  }
}

async function handleFileAction(button) {
  if (DEMO || !role) return;
  const op = button.dataset.value;
  const id = Number(button.dataset.id);
  if (op === 'open' || op === 'locate-file') {
    const j = job();
    if (!j || (op === 'open' && id && j.id !== id)) throw Error('업무를 다시 선택하세요.');
    fileRoom = { id: j.id, title: j.title, role, files: [], roles: [], canUpload: false, locate: op === 'locate-file' ? id : null };
  }
  const room = fileRoom;
  if (!room || room.busy || (!['open', 'locate-file'].includes(op) && !currentRoom(room))) return;
  const item = room.files.find((f) => f.file_id === id);
  if (modal.open) error('');
  room.busy = true;
  try {
    switch (op) {
      case 'open':
      case 'locate-file':
      case 'reload': return await refreshLibrary(room);
      case 'list': return showLibrary(room);
      case 'private': {
        const form = button.form;
        form.querySelectorAll('input[name="roles"]').forEach((input) => { input.checked = false; });
        updateFileForm(form);
        return;
      }
      case 'upload':
      case 'write':
      case 'link':
      case 'version':
      case 'share': return libraryForm(room, op, item);
      case 'submit': return fileSubmission(room, item);
      case 'text':
      case 'image':
      case 'download': return await filePreview(room, item, op);
      default: return await driveOperation(room, op, id, item);
    }
  } catch (e) {
    if (currentRoom(room)) {
      libraryStatus('');
      error(e.message);
    }
  } finally {
    room.busy = false;
  }
}
