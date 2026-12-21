'use strict';
for (const pre of document.querySelectorAll('pre')) {
  const code = pre.querySelector('code');
  if (!code || pre.classList.contains('diagram')) continue;
  const box = document.createElement('div');
  box.className = 'copybox';
  pre.before(box);
  box.append(pre);
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = '복사';
  button.setAttribute('aria-live', 'polite');
  box.append(button);
  let timer;
  button.addEventListener('click', async () => {
    clearTimeout(timer);
    try {
      await navigator.clipboard.writeText(code.textContent.trim());
      button.textContent = '복사 완료';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      button.textContent = '직접 복사';
    }
    timer = setTimeout(() => { button.textContent = '복사'; }, 2400);
  });
}
const sections = [...document.querySelectorAll('article h2')];
const links = [...document.querySelectorAll('aside a')];
if (sections.length) {
  function locate() {
    const current = sections.filter(h => h.getBoundingClientRect().top < 140).at(-1) || sections[0];
    links.forEach(link => link.classList.toggle('active', link.dataset.section === current.id));
  }
  locate();
  addEventListener('scroll',locate,{passive:true});
}

// 접힌 본문: #위치로 오거나 목차·요약 링크를 누르면 그 칸을 펼친다. '모두 펼치기'와 인쇄는 전부 연다.
function reveal(id) {
  const el = document.getElementById(id);
  for (let d = el && el.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
  return el;
}
function fromHash() {
  // 예전 주소의 #위치가 쉬운 쪽에 없으면 전체 문서의 같은 자리로 보낸다.
  const full = document.body.dataset.full;
  if (full && location.hash.length > 1 && !document.getElementById(decodeURIComponent(location.hash.slice(1)))) {
    location.replace(full + location.hash);
    return;
  }
  if (location.hash.length > 1) reveal(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
}
addEventListener('hashchange', fromHash);
fromHash();
document.addEventListener('click', e => {
  const a = e.target.closest('a[href^="#"]');
  if (a && a.getAttribute('href').length > 1) reveal(decodeURIComponent(a.getAttribute('href').slice(1)));
}, true);
const expand = document.querySelector('[data-expand]');
if (expand) expand.addEventListener('click', () => {
  const all = [...document.querySelectorAll('details.sec')];
  const open = !all.every(d => d.open);
  all.forEach(d => { d.open = open; });
  expand.textContent = open ? '모두 접기' : '모두 펼치기';
});
addEventListener('beforeprint', () => document.querySelectorAll('details.sec').forEach(d => { d.open = true; }));
