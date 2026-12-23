// 파일 보관함: 협업 운영의 '파일 보관함' 화면과, 처음 설치했을 때 업무함에 보이는 안내 한 줄.
// 예: '원드라이브 · 연결 전 [연결하기]'. 연결 창 자체는 ui/files.js(openDriveHub)가 그린다.
// 단추는 data-storage 속성만 쓰고 app.js의 data-action 처리와 섞지 않는다(ui/care.js와 같은 방식).
const storageCards = {
  onedrive: ['원드라이브', '‘이음’ 폴더 하나로 주고받기', '원드라이브의 ‘이음’ 폴더에 넣은 파일을 가져오고, 완성본을 같은 폴더로 보냅니다. 예: 폴더에 견적서.xlsx를 넣고 업무 자료실에서 가져오기'],
  drive: ['구글 드라이브', '완성본을 내 드라이브로 보내기', '이음이 만든 파일만 다시 보입니다. 예전부터 드라이브에 있던 파일은 내려받아 자료실에 올리세요. 예: 최종보고서.docx를 내 드라이브로 보내기'],
};
const storageKeyAsk = '이음 파일 보관함에 쓸 암호화 열쇠를 등록해 줘. 이음을 설치한 폴더에서 node scripts/setup-code.mjs --key-only 를 실행하면 돼. 열쇠 값은 화면이나 대화에 보여 주지 마.';
let storageView = null;
// [상태, 단추 이름]
function storageState(d) {
  if (!d) return ['확인 중', ''];
  if (d.failed) return ['상태를 읽지 못함', ''];
  if (d.connected) return ['연결됨', '관리'];
  if (d.processing || d.pending) return ['승인 대기', '이어서 하기'];
  if (d.configured) return ['계정 연결 전', '계정 연결하기'];
  return d.can_configure ? ['연결 전', '연결하기'] : ['서버 준비 필요', ''];
}
function storageCard(k) {
  const [name, title, text] = storageCards[k];
  const d = storageView?.[k];
  const [label, button] = storageState(d);
  return `<div class="ac-card storage-card" data-service="${k}"><h3>${name} <span class="storage-state${d?.connected ? ' is-on' : ''}">${label}</span></h3>
    <p><b>${title}</b></p><p>${text}</p>
    ${button ? `<div class="actions"><button type="button" class="${d.connected ? 'light' : 'primary'}" data-storage="${k}" aria-label="${name} ${button}">${button}</button></div>` : ''}</div>`;
}
function storageSectionHtml() {
  if (DEMO || !isOwner()) return '';
  const list = storageView ? Object.values(storageView) : [];
  const noKey = list.length > 0 && list.every((d) => !d.failed && !d.can_configure && !d.configured && !d.connected);
  return `<section class="ops-storage" id="ops-storage" aria-label="파일 보관함"><h2>파일 보관함</h2>
    <p>선택 기능입니다. 연결하지 않아도 업무 자료실에서 파일을 직접 올리고 내려받을 수 있습니다.</p>
    ${noKey ? `<div class="ac-card"><h3>먼저 암호화 열쇠가 필요합니다</h3>
      ${personalSite
        ? '<p>ChatGPT Sites의 이 사이트 설정에 비밀값 <code>IEUM_EVENTS_KEY</code>를 넣고 다시 게시하세요. 드라이브 연결에만 필요하고, 닷츠 새 업무 알림은 없어도 됩니다. <a class="inline-link" href="/guide/detail#install">자세한 순서</a></p>'
        : `<p>이음을 설치할 때 쓴 AI에게 아래 문구를 보내면 됩니다.</p><div class="prose" id="storage-key-ask">${h(storageKeyAsk)}</div>
      <div class="actions">${action('문구 복사', 'clip', 'copy', 'primary', 'data-target="storage-key-ask"')}</div>`}</div>` : ''}
    <div class="storage-cards">${Object.keys(storageCards).map(storageCard).join('')}</div>
    <p class="ops-muted">파일은 직접 누를 때만 오갑니다. 개인정보나 기관 내부 자료는 옮겨도 되는지 먼저 확인하세요.</p></section>`;
}
async function storageLoad() {
  if (DEMO || !isOwner()) return;
  const [drive, onedrive] = await Promise.all(['drive', 'onedrive'].map((k) => api(k + '/status', {}).catch(() => ({ failed: true }))));
  if (!drive || !onedrive) return;
  storageView = { drive, onedrive };
  const el = document.getElementById('ops-storage');
  if (el) el.outerHTML = storageSectionHtml();
}
// 업무도 연결도 없는 새 협업실에만. '나중에'를 누르면 이 기기에서 다시 보이지 않는다.
const storageLater = 'ieum-storage-later';
function storageHint() {
  if (DEMO || !isOwner() || state?.storage_linked !== false || state.jobs.length) return '';
  try { if (localStorage.getItem(storageLater)) return ''; } catch {}
  return `<section class="storage-hint" aria-label="파일 보관함 연결 안내">${icon('folder')}<div><b>구글 드라이브나 원드라이브를 쓰시나요?</b>
    <small>지금 연결해 두면 업무에서 파일을 바로 주고받습니다. 나중에 협업 운영 → 파일 보관함에서도 할 수 있습니다.</small></div>
    <div class="actions"><button type="button" class="flat" data-storage="later">나중에</button><button type="button" class="primary" data-storage="setup">연결하기</button></div></section>`;
}
async function storageClick(what) {
  if (what === 'setup') { location.hash = '#operations-storage'; return; }
  if (what === 'later') {
    try { localStorage.setItem(storageLater, '1'); } catch {}
    document.querySelector('.storage-hint')?.remove();
    return;
  }
  await openDriveHub(what);
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('click', async (e) => {
    const b = e?.target?.closest?.('[data-storage]');
    if (!b || b.disabled) return;
    e.preventDefault();
    b.disabled = true;
    try {
      await storageClick(b.dataset.storage);
    } catch (err) {
      error(err.message);
    } finally {
      b.disabled = false;
    }
  });
  // 연결 창을 닫으면 카드의 상태를 새로 읽는다.
  document.addEventListener('close', (e) => {
    if (e.target?.id === 'modal' && mode === 'operations' && operationSection() === 'storage') storageLoad().catch(() => {});
  }, true);
}
