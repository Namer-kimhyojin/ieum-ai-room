// 새 버전 알림: 공개된 버전 파일을 6시간에 한 번 뒤에서 읽어 소유자 화면에만 알려 준다.
// 협업실 주소나 계정 정보는 보내지 않는다. 읽지 못하면 조용히 넘어가고 30분 뒤 다시 본다. 스스로 올리지는 않는다.
const releaseUrl = 'https://namer-kimhyojin.github.io/ieum-ai-room/version.json';
let releaseCache = { at: 0, keep: 0, info: null };
function releaseNewer(a, b) {
  const [x, y] = [a.split('.').map(Number), b.split('.').map(Number)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}
async function releaseRead() {
  const r = await fetch(releaseUrl, { redirect: 'manual', signal: AbortSignal.timeout(8000) });
  if (r.status !== 200) return null;
  const text = await r.text();
  if (text.length > 8192) return null;
  const info = JSON.parse(text);
  if (!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(info?.version || '')) return null;
  const lines = (list) => (Array.isArray(list) ? list : []).filter((x) => typeof x === 'string').slice(0, 5).map((x) => x.slice(0, 160));
  return { version: info.version, changes: lines(info.changes), sites: lines(info.sites) };
}
// 지금 아는 내용을 바로 돌려준다. 오래됐으면 응답 뒤(env.defer)에 새로 읽는다.
// sites: ChatGPT Sites에서만 되는 기능은 그곳에만 알린다.
function releaseNotice(env, current, now = Date.now(), sites = false) {
  if (typeof env.defer === 'function' && now - releaseCache.at > releaseCache.keep) {
    releaseCache = { ...releaseCache, at: now, keep: 1800e3 };
    env.defer((async () => {
      try {
        const info = await releaseRead();
        if (info) releaseCache = { at: now, keep: 6 * 3600e3, info };
      } catch { /* 다음에 다시 본다 */ }
    })());
  }
  const { info } = releaseCache;
  return info && releaseNewer(info.version, current) ? { current, latest: info.version, changes: [...info.changes, ...(sites ? info.sites : [])] } : null;
}
