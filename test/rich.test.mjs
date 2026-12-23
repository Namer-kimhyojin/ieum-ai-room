// 비서가 보낸 글의 제목·목록·표를 모양대로 보여 준다(ui/rich.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const { rich, richBox } = runInNewContext(readFileSync('ui/rich.js', 'utf8') + '\n({ rich, richBox })', {
  h: (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';'),
});

test('제목·목록·굵은 글자·표를 기호 없이 보여 준다', () => {
  const html = rich('## 결론\n**오전 8시**로 정합니다.\n둘째 줄\n\n- 반죽 4시\n  - 오븐 예열\n* 판매 8시\n\n| 항목 | 값 |\n|---|:-:|\n| 빵 | 12개 |\n\n---\n끝');
  assert.match(html, /<h4>결론<\/h4>/);
  assert.match(html, /<p><b>오전 8시<\/b>로 정합니다\.\n둘째 줄<\/p>/);
  assert.match(html, /<ul><li>반죽 4시<\/li><li class="in">오븐 예열<\/li><li>판매 8시<\/li><\/ul>/);
  assert.match(html, /<div class="rich-table"><table><thead><tr><th>항목<\/th><th>값<\/th><\/tr><\/thead><tbody><tr><td>빵<\/td><td>12개<\/td><\/tr><\/tbody><\/table><\/div>/);
  assert.match(html, /<hr><p>끝<\/p>$/);
  assert.doesNotMatch(html, /\*\*|##|\|/);
});

test('글 속의 태그와 주소는 글자로만 남는다', () => {
  const html = rich('# <img src=x onerror=alert(1)>\n- **<b onclick=x>**\n| <i> | "b" |\n|---|---|\n| [열기](javascript:alert(1)) | `<s>` |');
  assert.doesNotMatch(html, /<(img|i|s|a|b onclick)\b/);
  assert.match(html, /<code>&#60;s&#62;<\/code>/);
  assert.match(html, /\[열기\]\(javascript:alert\(1\)\)/);
});

test('기호가 없는 글과 어중간한 기호는 쓴 그대로 둔다', () => {
  assert.equal(rich('한 줄\n  두 칸 들여 쓴 줄\n\n1. 첫째\n2. 둘째'), '<p>한 줄\n  두 칸 들여 쓴 줄</p><p>1. 첫째\n2. 둘째</p>');
  assert.equal(rich('2 * 3 ** 4 | 5\n#태그 -10도'), '<p>2 * 3 ** 4 | 5\n#태그 -10도</p>');
  assert.equal(rich('```\n## 그대로\n```'), '<pre>## 그대로</pre>');
  assert.equal(rich('```\n닫지 않음'), '<pre>닫지 않음</pre>');
  assert.equal(rich(''), '');
  assert.equal(rich(null), '');
});

test('칸 수가 다른 표도 줄을 잃지 않고, 긴 글도 빠르다', () => {
  assert.match(rich('| a | b |\n|---|---|\n| 1 |\n| 1 | 2 | 3 |'), /<td>1<\/td><td><\/td><\/tr><tr><td>1<\/td><td>2 \| 3<\/td>/);
  const start = Date.now();
  rich('**'.repeat(20000) + '\n' + '| a '.repeat(20000) + '\n' + '`'.repeat(20001));
  assert.ok(Date.now() - start < 1000);
});

test('복사 단추는 원래 글을 그대로 복사한다', () => {
  assert.equal(richBox('## 결론\n"8시"', 'summary'), '<div class="prose rich" id="summary" data-copy="## 결론\n&#34;8시&#34;"><h4>결론</h4><p>&#34;8시&#34;</p></div>');
  assert.match(readFileSync('ui/app.js', 'utf8'), /dataset\.copy \?\? .*textContent/);
});

test('칸이 지나치게 많거나 구분선과 맞지 않는 표는 그리지 않고 글로 둔다', () => {
  const many = '|'.repeat(6000) + '\n-|-\n' + '|\n'.repeat(3000);
  const began = Date.now(), html = rich(many);
  assert.ok(Date.now() - began < 500 && html.length < many.length * 4, html.length + '자');
  assert.doesNotMatch(html, /<table>/);
  const wide = Array(40).fill('가').join('|') + '\n' + Array(40).fill('-').join('|') + '\n';
  assert.doesNotMatch(rich(wide), /<table>/);
  assert.match(rich('가|나\n-|-\n' + '|\n'.repeat(9000)), /^<pre>/, '줄이 너무 많은 표도 글로 둔다');
  assert.match(rich('| 가 | 나 |\n|---|---|\n| 1 | 2 |'), /<table>/);
});

test('한 줄 코드와 닫는 줄 뒤의 글, 가린 이름의 별표를 잃지 않는다', () => {
  assert.equal(rich('실행\n```npm install```\n## 비용\n3만원'), '<p>실행\n<code>npm install</code></p><h4>비용</h4><p>3만원</p>');
  assert.equal(rich('```js\nnpm start\n``` 를 실행하세요.\n끝'), '<pre>npm start</pre><p>를 실행하세요.\n끝</p>');
  assert.equal(rich('```주의: 먼저 저장\n내용\n```'), '<pre>주의: 먼저 저장\n내용</pre>');
  for (const s of ['홍**님, 김**님, 이**님', '당첨자: 홍** (010-****-1234), 김** (010-****-5678)', '성인 10,000원**, 어린이 5,000원** (**부가세 별도)']) assert.equal(rich(s), '<p>' + s + '</p>');
  assert.equal(rich('총 **30만원**입니다. **(필수)** **“인용”**이라고'), '<p>총 <b>30만원</b>입니다. <b>(필수)</b> <b>“인용”</b>이라고</p>');
});
