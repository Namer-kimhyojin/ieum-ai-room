// Probe only this site's OAuth discovery documents, as an external app
// would see them before it has a connection.
async function probeOAuthDiscovery(request, origin, resource, signal) {
  const path = '/.well-known/oauth-protected-resource' + resource;
  try {
    const response = await request(new URL(path, origin), {
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'manual',
      headers: { Accept: 'application/json' },
      signal,
    });
    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400))
      return 'redirect';
    const json = (response.headers.get('content-type') || '').includes('application/json');
    if ((response.status === 401 || response.status === 403) && !json) return 'blocked';
    if (!response.ok || !json) return 'error';
    const meta = await response.json();
    return meta?.resource === origin + resource &&
      Array.isArray(meta.authorization_servers) && meta.authorization_servers.some((server) => {
        try { return new URL(server).origin === origin; } catch { return false; }
      }) ? 'reachable' : 'error';
  } catch {
    return 'error';
  }
}
async function showConnectionCheck() {
  if (!isOwner() || DEMO || modal.open || !['operations', 'agents'].includes(mode)) return;
  const origin = location.origin;
  const workspace = state?.compose_workspace;
  dialog('뮤즈·듀엣 연결 점검', '<section id="connection-check-result" role="status"><p>현재 협업실의 승인 기록과 외부에서 접근할 수 있는 주소를 확인하고 있습니다.</p></section>');
  const result = $('#connection-check-result');
  const signal = AbortSignal.timeout(6000);
  const values = await Promise.allSettled([
    api('connectioncheck', {}),
    probeOAuthDiscovery(fetch, origin, '/muse-work/bridge', signal),
    probeOAuthDiscovery(fetch, origin, '/bridge', signal),
  ]);
  if (!isOwner() || !['operations', 'agents'].includes(mode) || !modal.open || state?.compose_workspace !== workspace ||
      $('#connection-check-result') !== result) return;
  const [account, museProbe, duetProbe] = values.map((value) => value.status === 'fulfilled' ? value.value : null);
  const captions = {
    reachable: '외부 앱에서 OAuth 주소를 열 수 있습니다.',
    blocked: '사이트 로그인 화면이 외부 OAuth 요청을 차단합니다.',
    redirect: 'OAuth 주소가 다른 화면으로 이동합니다. 외부 앱에서 사용할 주소를 확인하세요.',
    error: 'OAuth 주소 응답을 확인하지 못했습니다. 잠시 후 다시 점검하세요.',
  };
  const at = (stamp) => Number.isFinite(stamp) && stamp > 0 ? time(stamp) : '기록 없음';
  const oauthState = (value) => {
    if (!account) return '승인 기록 확인 실패';
    if (!value) return '이 협업실에 업무용 OAuth 승인 없음';
    if (value.access_expired) return value.refresh_available ? '토큰 만료 · 앱의 다음 호출에서 갱신 대기' : '재승인 필요';
    return value.last_tool_call ? 'OAuth 승인 및 도구 호출 확인' : 'OAuth 승인됨 · 첫 호출 대기';
  };
  const triggerState = !account ? '확인 실패'
    : !account.duet.trigger.ready ? '서버 설정 필요'
    : !account.duet.trigger.configured ? 'API 트리거 미등록'
    : !account.duet.trigger.valid ? '업무 OAuth 또는 MCP 재승인 및 호출 재연결 필요'
    : account.duet.trigger.enabled ? 'API 트리거 저장됨 · 실제 루틴 실행 기록 대조 필요'
    : 'API 트리거 저장됨 · 자동 점검 꺼짐';
  const copy = (id, message) => message
    ? action('확인 문구 복사', 'clip', 'copy', 'light', 'data-target="' + id + '"') +
      '<pre class="connection-check-copy" hidden id="' + id + '">' + h(message) + '</pre>'
    : '';
  const bits = [
    ['뮤즈', museProbe, account?.muse?.oauth, '최근 5분 REST 조회', at(account?.muse?.last_rest),
      museProbe === 'reachable' ? copy('check-muse-text', PROMPTS.muse.oauthCheck) : ''],
    ['듀엣', duetProbe, account?.duet?.oauth, '자동 호출', triggerState,
      duetProbe === 'reachable' ? copy('check-duet-text', PROMPTS.duet.checkMcp) : ''],
  ];
  const blocked = museProbe === 'blocked' || duetProbe === 'blocked';
  result.removeAttribute('role');
  result.innerHTML = `<div class="connection-check">
    <p>점검한 협업실 <code>${h(origin)}</code></p>
    ${blocked ? '<p class="connection-check-warn">현재 주소에서는 뮤즈와 듀엣의 외부 OAuth 연결이 차단될 수 있습니다. 이미 다른 협업실에서 승인했다면, 해당 협업실 주소와 앱에 등록한 서버 주소를 대조하세요.</p>' : ''}
    ${bits.map(([name, probe, oauth, label, value, controls]) => `<article>
      <h3>${name}</h3>
      <p>${h(captions[probe] || captions.error)}</p>
      <dl><div><dt>업무 연결</dt><dd>${h(oauthState(oauth))}</dd></div>
        <div><dt>최근 도구 호출</dt><dd>${h(at(oauth?.last_tool_call))}</dd></div>
        <div><dt>${label}</dt><dd>${h(value)}</dd></div></dl>
      <div class="actions">${controls}</div>
    </article>`).join('')}
    <div class="actions">${action('닫기','close','','primary')}</div>
  </div>`;
}
