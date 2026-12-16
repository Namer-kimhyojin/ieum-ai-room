async function downloadAutonomy(scope, id, format) {
  if (
    DEMO ||
    !isOwner() ||
    !['job', 'debate'].includes(scope) ||
    !Number.isSafeInteger(id) ||
    !['docx', 'hwpx', 'pptx', 'xlsx', 'pdf', 'png'].includes(format)
  )
    return;
  const identity = state?.compose_workspace;
  if (!identity) throw Error('다시 로그인하세요.');
  const res = await fetch('/api/autonomy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...workspaceHeaders() },
    body: JSON.stringify({ action: 'download', scope, id, format }),
    cache: 'no-store',
  });
  if (!res.ok) throw Error((await res.json().catch(() => null))?.error || '문서를 가져오지 못했습니다.');
  const data = await res.arrayBuffer();
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
  if (digest !== res.headers.get('X-Ieum-SHA256') || identity !== state?.compose_workspace || !isOwner())
    throw Error('다운로드 계정이나 파일 내용이 달라졌습니다.');
  const a = document.createElement('a');
  a.download =
    '이음_' +
    (scope === 'job' ? '업무' : '토론') +
    '_' +
    id +
    (format === 'png' ? '_미리보기' : '') +
    '.' +
    format;
  a.href = URL.createObjectURL(new Blob([data], { type: res.headers.get('Content-Type') }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
