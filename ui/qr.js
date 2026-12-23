// 주소를 QR 그림(SVG 글)으로. 외부 도구 없이 134바이트까지(QR 1~6판, 오류 정정 L). 더 길면 빈 글을 돌려준다.
// 협업실 화면과 PC 연결 도구 창이 같은 파일을 쓴다. 예: qrSvg(location.origin + '/room')
const qrSvg = (text) => {
  // [자료 코드워드, 오류 정정 코드워드, 묶음 수, 가운데 정렬 무늬 자리]
  const PLAN = [[19, 7, 1, 0], [34, 10, 1, 18], [55, 15, 1, 22], [80, 20, 1, 26], [108, 26, 1, 30], [136, 18, 2, 34]];
  const bytes = [...new TextEncoder().encode(text)], v = PLAN.findIndex((p) => bytes.length <= p[0] - 2);
  if (v < 0) return '';
  const [size, ecLen, blocks, mid] = PLAN[v], n = 21 + v * 4;
  // 자료: 바이트 방식(0100) + 길이 8비트 + 글 + 끝 표시, 남는 자리는 236·17
  let bits = '0100' + bytes.length.toString(2).padStart(8, '0') + bytes.map((b) => b.toString(2).padStart(8, '0')).join('') + '0000';
  const data = bits.match(/.{8}/g).map((b) => parseInt(b, 2));
  for (let i = 0; data.length < size; i++) data.push(i % 2 ? 17 : 236);
  // 오류 정정(리드·솔로몬, GF(256) · 0x11d)
  const exp = [], log = [];
  for (let i = 0, x = 1; i < 255; i++) { exp[i] = x; log[x] = i; x = x << 1 ^ (x > 127 ? 0x11d : 0); }
  const mul = (a, b) => (a && b ? exp[(log[a] + log[b]) % 255] : 0);
  let gen = [1];
  for (let i = 0; i < ecLen; i++) gen = [...gen, 0].map((g, j) => g ^ mul(gen[j - 1] || 0, exp[i]));
  const parts = [], checks = [];
  for (let b = 0; b < blocks; b++) {
    const part = data.slice(b * size / blocks, (b + 1) * size / blocks);
    const rest = [...part, ...Array(ecLen).fill(0)];
    for (let i = 0; i < part.length; i++) { const f = rest[i]; if (f) gen.forEach((g, j) => { rest[i + j] ^= mul(g, f); }); }
    parts.push(part); checks.push(rest.slice(part.length));
  }
  const weave = (list) => list[0].flatMap((_, i) => list.map((p) => p[i]));
  bits = [...weave(parts), ...weave(checks)].map((b) => b.toString(2).padStart(8, '0')).join('');
  // 고정 무늬
  const grid = Array.from({ length: n }, () => Array(n).fill(null));
  const square = (cx, cy, r, dark) => {
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++)
      if (grid[cy + y]?.[cx + x] !== undefined) grid[cy + y][cx + x] = dark(Math.max(Math.abs(x), Math.abs(y)));
  };
  for (const [x, y] of [[3, 3], [n - 4, 3], [3, n - 4]]) square(x, y, 4, (d) => d !== 2 && d !== 4);
  if (mid) square(mid, mid, 2, (d) => d !== 1);
  for (let i = 8; i < n - 8; i++) grid[6][i] = grid[i][6] = i % 2 === 0;
  // 형식 정보 15칸: 오류 정정 L(01) + 가림 무늬 0
  let form = 0b01000 << 10;
  for (let i = 4; i >= 0; i--) if (form >> (i + 10) & 1) form ^= 0x537 << i;
  form = (0b01000 << 10 | form) ^ 0x5412;
  for (let i = 0; i < 15; i++) {
    const dark = !!(form >> i & 1);
    grid[i < 6 ? i : i < 8 ? i + 1 : n - 15 + i][8] = dark;
    grid[8][i < 8 ? n - 1 - i : i < 9 ? 7 : 14 - i] = dark;
  }
  grid[n - 8][8] = true;
  // 자료를 오른쪽 아래부터 두 줄씩 지그재그로. 가림 무늬 0: (가로+세로)가 짝수인 칸 뒤집기
  let at = 0;
  for (let right = n - 1, up = true; right > 0; right -= right === 8 ? 3 : 2, up = !up)
    for (let i = 0; i < n; i++) for (const x of [right, right - 1]) {
      const y = up ? n - 1 - i : i;
      if (grid[y][x] === null) grid[y][x] = (bits[at++] === '1') !== ((x + y) % 2 === 0);
    }
  const path = grid.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x + 4} ${y + 4}h1v1h-1z` : ''))).join('');
  return `<svg viewBox="0 0 ${n + 8} ${n + 8}" role="img" aria-label="휴대폰으로 찍는 QR" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${n + 8}v${n + 8}H0z"/><path d="${path}"/></svg>`;
};
