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
// 협업 운영을 열 때 백그라운드로 외부 OAuth 주소 도달 여부만 확인한다(대화상자 없음).
// 막혔을 때만 해당 비서 카드와 '조치 필요' 띠에 한 줄 경고를 띄운다.
// 예: '뮤즈 · 사이트 로그인 화면이 외부 OAuth 요청을 막고 있습니다 · 공개 범위 확인 필요'
const oauthReachPaths = { muse: '/muse-work/bridge', duet: '/bridge' };
const oauthReachTexts = {
  blocked: '사이트 로그인 화면이 외부 OAuth 요청을 막고 있습니다 · 공개 범위 확인 필요',
  redirect: 'OAuth 주소가 다른 화면으로 이동합니다 · 공개 범위 확인 필요',
};
// 비공개 ChatGPT Sites는 로그인한 사람만 들어오므로 막히는 것이 정상이다. 공개로 바꾸게 하지 않고 PC 연결 도구를 권한다.
const oauthReachSites = '비공개 사이트라 앱에서 바로 연결할 수 없습니다 · PC 연결 도구 필요';
const oauthReach = { key: '', at: 0, busy: false, roles: {} };
function oauthReachWarning(k) {
  const key = (typeof role === 'string' ? role : '') + '/' + (state?.compose_workspace || '');
  const text = oauthReach.key === key ? oauthReachTexts[oauthReach.roles[k]] || '' : '';
  return text && typeof personalSite !== 'undefined' && personalSite ? oauthReachSites : text;
}
async function checkOAuthReach(request = fetch) {
  if (typeof isOwner !== 'function' || !isOwner() || DEMO || oauthReach.busy) return;
  const key = role + '/' + (state?.compose_workspace || '');
  // 같은 협업실에서는 10분에 한 번만 확인한다.
  if (oauthReach.key === key && Date.now() - oauthReach.at < 600000) return;
  oauthReach.busy = true;
  try {
    const signal = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(6000) : undefined;
    const entries = Object.entries(oauthReachPaths);
    const results = await Promise.all(entries.map(([, path]) => probeOAuthDiscovery(request, location.origin, path, signal)));
    if (key !== role + '/' + (state?.compose_workspace || '')) return;
    oauthReach.key = key;
    oauthReach.at = Date.now();
    oauthReach.roles = Object.fromEntries(entries.map(([k], i) => [k, results[i]]));
  } finally {
    oauthReach.busy = false;
  }
  if (mode === 'operations') automationCenter.redraw?.();
}
