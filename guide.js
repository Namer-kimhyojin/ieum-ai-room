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
const menu = document.querySelector('.menu');
const nav = document.querySelector('#nav');
menu.addEventListener('click', () => {
  const open = menu.getAttribute('aria-expanded') !== 'true';
  menu.setAttribute('aria-expanded',String(open));
  nav.classList.toggle('open', open);
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && nav.classList.contains('open')) {
    menu.click();
    menu.focus();
  }
});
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
