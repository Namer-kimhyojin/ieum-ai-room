// 파일 보관함: 협업 운영의 '파일 보관함' 화면과, 처음 설치했을 때 업무함에 보이는 안내 한 줄.
// 예: '원드라이브 · 연결 전 [연결하기]'. 연결 창 자체는 ui/files.js(openDriveHub)가 그린다.
// 단추는 data-storage 속성만 쓰고 app.js의 data-action 처리와 섞지 않는다(ui/care.js와 같은 방식).
// [이름, 오가는 그림, 다른 점 한 줄, 예, 곁글]
const storageCards = {
  onedrive: ['원드라이브', ['이음', '⇄', '원드라이브 ‘이음’ 폴더'], '‘이음’ 폴더에 넣은 파일을 가져오고, 완성본을 같은 폴더로 보냅니다.', '폴더에 견적서.xlsx 넣기 → 업무 자료실에서 가져오기', ''],
  drive: ['구글 드라이브', ['이음', '→', '구글 내 드라이브'], '완성본을 내 드라이브로 보냅니다. 이음이 만든 파일만 다시 가져올 수 있습니다.', '최종보고서.docx를 내 드라이브로 보내기', '예전부터 드라이브에 있던 파일은 내려받아 자료실에 올리세요.'],
};
const storageKeyAsk = '이음 파일 보관함에 쓸 암호화 열쇠를 등록해 줘. 이음을 설치한 폴더에서 node scripts/setup-code.mjs --key-only 를 실행하면 돼. 열쇠 값은 화면이나 대화에 보여 주지 마.';
let storageView = null;
// [상태, 단추 이름, 상태 색]
function storageState(d) {
  if (!d) return ['확인 중', '', ''];
  if (d.failed) return ['상태를 읽지 못함', '', 'is-bad'];
  if (d.connected) return ['연결됨', '관리', 'is-ok'];
  if (d.processing || d.pending) return ['승인 기다리는 중', '이어서 하기', 'is-wait'];
  if (d.configured) return ['계정 연결 전', '계정 연결하기', 'is-wait'];
  return d.can_configure ? ['연결 전', '연결하기', ''] : ['준비 필요', '', 'is-wait'];
}
function storageCard(k) {
  const [name, [from, arrow, to], text, example, note] = storageCards[k];
  const d = storageView?.[k];
  const [label, button, tone] = storageState(d);
  return `<section class="pane storage-card" data-service="${k}"><h2>${name} <span class="state ${tone}">${label}</span></h2>
    <p class="st-flow" aria-hidden="true"><span>${from}</span><i>${arrow}</i><span>${to}</span></p>
    <p>${text}</p><p class="st-note">예: ${example}</p>${note ? `<p class="st-note">${note}</p>` : ''}
    ${button ? `<div class="actions"><button type="button" class="light" data-storage="${k}" aria-label="${name} ${button}">${button}</button></div>`
      : d?.failed ? (d.why ? `<p class="st-note">${h(d.why)}</p>`
        // 까닭을 모를 때만 ‘다시 읽기’ 단추 하나. ‘새로고침하세요’라고 하지 않는다
        : `<div class="actions"><button type="button" class="light" data-storage="reload" aria-label="${name} 상태 다시 읽기">다시 읽기</button></div>`) : ''}</section>`;
}
function storageSectionHtml() {
  if (DEMO || !isOwner()) return '';
  const list = storageView ? Object.values(storageView) : [];
  const noKey = list.length > 0 && list.every((d) => !d.failed && !d.can_configure && !d.configured && !d.connected);
  return `<section class="ops-storage" id="ops-storage" aria-label="파일 보관함">
    ${noKey ? `<div class="pane st-key"><h2>먼저 암호화 열쇠가 필요합니다</h2>
      ${personalSite
        ? '<p>ChatGPT Sites의 이 사이트 설정에 비밀값 <code>IEUM_EVENTS_KEY</code>를 넣고 다시 게시하세요. 드라이브 연결에만 필요하고, 닷츠 새 업무 알림은 없어도 됩니다. <a class="inline-link" href="/guide/detail#install">자세한 순서</a></p>'
        : `<p>이음을 설치할 때 쓴 AI에게 아래 문구를 보내면 됩니다.</p><div class="prose" id="storage-key-ask">${h(storageKeyAsk)}</div>
      <div class="actions">${action('문구 복사', 'clip', 'copy', 'primary', 'data-target="storage-key-ask"')}</div>`}</div>` : ''}
    <div class="storage-cards">${Object.keys(storageCards).map(storageCard).join('')}</div>
    <ul class="st-keep"><li>연결하지 않아도 됩니다. 업무 자료실에서 파일을 직접 올리고 내려받을 수 있습니다.</li>
      <li>파일은 직접 누를 때만 오갑니다. 개인정보나 기관 내부 자료는 옮겨도 되는지 먼저 확인하세요.</li></ul></section>`;
}
async function storageLoad() {
  if (DEMO || !isOwner()) return;
  // 못 읽었으면 까닭을 함께 둔다(ui/app.js failWhy). 까닭을 모르면 why가 비고, 카드가 ‘다시 읽기’ 단추를 보인다.
  // 예) 저장소가 쉬는 중 → { failed: true, why: '저장소가 쉬는 중이라 … 오전 9시(한국 시각)에 저절로 다시 열립니다.' }
  const [drive, onedrive] = await Promise.all(['drive', 'onedrive'].map((k) => api(k + '/status', {}).catch((e) => ({ failed: true, why: typeof failWhy === 'function' ? failWhy(e) : '' }))));
  if (!drive || !onedrive) return;
  storageView = { drive, onedrive };
  const el = document.getElementById('ops-storage');
  if (!el) return;
  // 새로 그려도 누르던 단추에 초점을 남긴다.
  const held = el.contains?.(document.activeElement) && document.activeElement.dataset.storage;
  el.outerHTML = storageSectionHtml();
  if (held) document.querySelector('[data-storage="' + held + '"]')?.focus({ preventScroll: true });
}
// 업무도 연결도 없는 새 협업실에만. '나중에'를 누르면 이 기기에서 다시 보이지 않는다.
const storageLater = 'ieum-storage-later';
function storageHint() {
  if (DEMO || !isOwner() || state?.storage_linked !== false || state.jobs.length) return '';
  try { if (localStorage.getItem(storageLater)) return ''; } catch {}
  return `<li class="todo storage-hint"><div class="todo-text"><b>구글 드라이브나 원드라이브 연결하기</b>
    <span>안 해도 됩니다. 연결하면 업무에서 파일을 바로 주고받습니다.</span></div>
    <div class="todo-actions"><button type="button" class="light" data-storage="setup" aria-label="파일 보관함 연결하기">연결하기</button><button type="button" class="flat" data-storage="later">나중에</button></div></li>`;
}
async function storageClick(what) {
  if (what === 'setup') { location.hash = '#operations-storage'; return; }
  if (what === 'later') {
    try { localStorage.setItem(storageLater, '1'); } catch {}
    if (typeof render === 'function') render();
    return;
  }
  if (what === 'reload') return storageLoad();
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
