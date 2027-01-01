// 3D로 그리는 붓. 바깥 도구 없이 브라우저의 WebGL2만 쓴다(보안 규칙 script-src 'self'를 지키고, 내려받을 것을 늘리지 않는다).
// 장면은 매번 모양을 하나씩 얹어 그린다. 모양은 여섯 가지: box 모서리 둥근 상자 · ball 공과 알약 · orb 찌그러진 공 · can 원기둥 · star 네 갈래 별 · shade 그림자만 받는 바닥
// 예) const s = scene3d(canvas); s.begin(); s.add('box', m3.at(0, 1, 0), [1, 0.5, 1], 0.1, '#4a49c9'); s.end(camera)
const m3 = {
  // 4×4 행렬(세로 먼저). at은 자리와 돌림: ry 좌우, rx 앞뒤, rz 옆으로
  at(x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, s = 1) {
    const a = Math.cos(ry), b = Math.sin(ry), c = Math.cos(rx), d = Math.sin(rx), e = Math.cos(rz), f = Math.sin(rz);
    return [(a * e + b * d * f) * s, c * f * s, (a * d * f - b * e) * s, 0, (b * d * e - a * f) * s, c * e * s, (b * f + a * d * e) * s, 0, b * c * s, -d * s, a * c * s, 0, x, y, z, 1];
  },
  mul(a, b) {
    const o = new Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    return o;
  },
  look([ex, ey, ez], [tx, ty, tz]) {
    let zx = ex - tx, zy = ey - ty, zz = ez - tz;
    const l = Math.hypot(zx, zy, zz) || 1; zx /= l; zy /= l; zz /= l;
    let xx = zz, xz = -zx; const k = Math.hypot(xx, xz) || 1; xx /= k; xz /= k;
    const yx = zy * xz, yy = zz * xx - zx * xz, yz = -zy * xx;
    return [xx, yx, zx, 0, 0, yy, zy, 0, xz, yz, zz, 0, -(xx * ex + xz * ez), -(yx * ex + yy * ey + yz * ez), -(zx * ex + zy * ey + zz * ez), 1];
  },
  // 원근. sx·sy는 화면 가운데를 옆으로 옮기는 값(-1~1): 옆에 창이 떠 있을 때 남은 자리의 가운데에 장면을 둔다
  lens(fov, aspect, near, far, sx = 0, sy = 0) {
    const f = 1 / Math.tan(fov / 2);
    return [f / aspect, 0, 0, 0, 0, f, 0, 0, -sx, -sy, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0];
  },
  flat(r, n, f) { return [1 / r, 0, 0, 0, 0, 1 / r, 0, 0, 0, 0, 2 / (n - f), 0, 0, 0, (f + n) / (n - f), 1]; },
  // 3D 자리 → 화면 자리(0~1). 뒤에 있으면 null
  spot(vp, x, y, z) {
    const w = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
    if (w <= 0) return null;
    return [((vp[0] * x + vp[4] * y + vp[8] * z + vp[12]) / w + 1) / 2, (1 - (vp[1] * x + vp[5] * y + vp[9] * z + vp[13]) / w) / 2];
  },
};
const sceneInk = new Map();
// '#4a49c9' → 빛 계산에 쓰는 값 세 개
function sceneColor(hex) {
  let c = sceneInk.get(hex);
  if (!c) sceneInk.set(hex, c = [1, 3, 5].map((i) => Math.pow(parseInt(hex.slice(i, i + 2), 16) / 255, 2.2)));
  return c;
}
const sceneShapes = {
  // 공을 여덟 조각으로 벌려 상자로 만든다. 모서리가 늘 같은 둥글기로 남는다(steps가 클수록 매끈하다)
  box(steps) {
    const line = [], out = [];
    for (let i = steps; i >= 0; i--) line.push([-Math.tan((i / steps) * Math.PI / 4), -1]);
    for (let i = 0; i <= steps; i++) line.push([Math.tan((i / steps) * Math.PI / 4), 1]);
    for (let axis = 0; axis < 3; axis++) for (const side of [-1, 1]) {
      const put = ([u, su], [v, sv]) => {
        const n = [0, 0, 0], c = [0, 0, 0], l = Math.hypot(1, u, v);
        n[axis] = side / l; c[axis] = side;
        n[(axis + 1) % 3] = u / l; c[(axis + 1) % 3] = su;
        n[(axis + 2) % 3] = v / l; c[(axis + 2) % 3] = sv;
        return [...n, ...c];
      };
      for (let i = 0; i + 1 < line.length; i++) for (let j = 0; j + 1 < line.length; j++) {
        const a = put(line[i], line[j]), b = put(line[i + 1], line[j]), c = put(line[i + 1], line[j + 1]), d = put(line[i], line[j + 1]);
        out.push(...(side > 0 ? [a, b, c, a, c, d] : [a, c, b, a, d, c]).flat());
      }
    }
    return out;
  },
  orb() { const v = sceneShapes.box(4), out = []; for (let i = 0; i < v.length; i += 6) out.push(v[i], v[i + 1], v[i + 2], v[i], v[i + 1], v[i + 2]); return out; },
  can(n = 36) {
    const out = [], p = (i) => [Math.cos((i / n) * 2 * Math.PI), Math.sin((i / n) * 2 * Math.PI)];
    for (let i = 0; i < n; i++) {
      const [a, b] = p(i), [c, d] = p(i + 1), v = (nx, ny, nz, x, y, z) => [nx, ny, nz, x, y, z];
      out.push(...v(a, 0, b, a, -1, b), ...v(a, 0, b, a, 1, b), ...v(c, 0, d, c, 1, d), ...v(a, 0, b, a, -1, b), ...v(c, 0, d, c, 1, d), ...v(c, 0, d, c, -1, d));
      out.push(...v(0, 1, 0, 0, 1, 0), ...v(0, 1, 0, c, 1, d), ...v(0, 1, 0, a, 1, b), ...v(0, -1, 0, 0, -1, 0), ...v(0, -1, 0, a, -1, b), ...v(0, -1, 0, c, -1, d));
    }
    return out;
  },
  star(n = 48, m = 12) {
    const out = [], at = (i, j) => {
      const a = (i / n) * 2 * Math.PI, b = (j / m - 0.5) * Math.PI, r = 0.5 + 0.5 * Math.pow(Math.abs(Math.cos(2 * a)), 2.2);
      return [Math.cos(a) * r * Math.cos(b), Math.sin(a) * r * Math.cos(b), Math.sin(b)];
    };
    const nor = (i, j) => {
      const e = 0.05, [p, q, s, t] = [at(i + e, j), at(i - e, j), at(i, Math.min(m, j + e)), at(i, Math.max(0, j - e))];
      const u = p.map((v, k) => v - q[k]), w = s.map((v, k) => v - t[k]), x = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...x);
      return l > 1e-9 ? x.map((v) => v / l) : [0, 0, j ? 1 : -1];
    };
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
      const v = (a, b) => [...nor(a, b), ...at(a, b)], a = v(i, j), b = v(i + 1, j), c = v(i + 1, j + 1), d = v(i, j + 1);
      out.push(...a, ...b, ...c, ...a, ...c, ...d);
    }
    return out;
  },
};
function scene3d(canvas) {
  const gl = canvas?.getContext?.('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: 'low-power' });
  if (!gl) return null;
  const head = '#version 300 es\nprecision highp float;precision highp int;precision highp sampler2DShadow;\n';
  const vert = head + `layout(location=0) in vec3 n;layout(location=1) in vec3 c;layout(location=2) in mat4 m;layout(location=6) in vec4 b;layout(location=7) in vec4 t;
    uniform mat4 vp,lp;uniform int kind;out vec3 N,P;out vec4 C,L;
    void main(){vec3 p=kind==0?c*(b.xyz-b.w)+n*b.w:c*b.xyz,q=kind==0?n:normalize(n/b.xyz);vec4 w=m*vec4(p,1.);N=mat3(m)*q;P=w.xyz;C=t;L=lp*w;gl_Position=vp*w;}`;
  const frag = head + `in vec3 N,P;in vec4 C,L;uniform sampler2DShadow map;uniform vec3 eye,sun;uniform int kind;out vec4 O;
    float lit(vec3 n){vec3 q=L.xyz/L.w*.5+.5;if(q.x<0.||q.x>1.||q.y<0.||q.y>1.||q.z>1.)return 1.;float e=.0011+.0022*(1.-max(dot(n,sun),0.)),s=0.;
      for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++)s+=texture(map,vec3(q.xy+vec2(x,y)*.0009,q.z-e));return s/9.;}
    void main(){vec3 n=normalize(N);float s=lit(n);if(kind==3){float d=length(P.xz-vec2(1.,0.));O=vec4(vec3(.10,.12,.34)*.24,.24)*(1.-s)*smoothstep(19.,11.,d);return;}
      vec3 v=normalize(eye-P);float d=max(dot(n,sun),0.)*mix(.25,1.,s),r=pow(1.-max(dot(n,v),0.),3.),g=pow(max(dot(n,normalize(v+sun)),0.),42.)*s;
      vec3 a=mix(vec3(.34,.33,.38),vec3(.50,.52,.58),n.y*.5+.5),c=C.rgb*(a+vec3(1.02,.97,.88)*d*.62)+r*.04+g*.08;c=mix(c,C.rgb*1.25,C.a);O=vec4(pow(min(c,vec3(1.)),vec3(1./2.2)),1.);}`;
  const dark = head + 'out vec4 O;void main(){O=vec4(1.);}';
  const program = (v, f) => {
    const p = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(p, s); }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
    const at = {}; for (const k of ['vp', 'lp', 'kind', 'map', 'eye', 'sun']) at[k] = gl.getUniformLocation(p, k);
    return { p, at };
  };
  const main = program(vert, frag), cast = program(vert, dark);
  if (!main || !cast) return null;
  const kinds = { box: [0, sceneShapes.box(2)], ball: [0, sceneShapes.box(5)], orb: [1, sceneShapes.orb()], can: [1, sceneShapes.can()], star: [1, sceneShapes.star()], shade: [3, sceneShapes.can(40)] }, mesh = {};
  for (const [name, [kind, list]] of Object.entries(kinds)) {
    const vao = gl.createVertexArray(), body = gl.createBuffer(), each = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, body); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list), gl.STATIC_DRAW);
    for (const i of [0, 1]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 24, i * 12); }
    gl.bindBuffer(gl.ARRAY_BUFFER, each);
    for (let i = 0; i < 6; i++) { gl.enableVertexAttribArray(2 + i); gl.vertexAttribPointer(2 + i, 4, gl.FLOAT, false, 96, i * 16); gl.vertexAttribDivisor(2 + i, 1); }
    mesh[name] = { kind, vao, each, size: list.length / 6, data: new Float32Array(24 * 64), n: 0 };
  }
  const wide = 2048, tex = gl.createTexture(), box = gl.createFramebuffer();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, wide, wide, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  gl.bindFramebuffer(gl.FRAMEBUFFER, box);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  const sun = [-0.42, 0.79, 0.45], sunLook = m3.mul(m3.flat(14.5, 1, 60), m3.look([1 + sun[0] * 30, sun[1] * 30, sun[2] * 30], [1, 0, 0]));
  const draw = (pr, vp, eye, catcher) => {
    gl.useProgram(pr.p);
    gl.uniformMatrix4fv(pr.at.vp, false, vp); gl.uniformMatrix4fv(pr.at.lp, false, sunLook);
    if (pr.at.eye) gl.uniform3fv(pr.at.eye, eye);
    if (pr.at.sun) gl.uniform3fv(pr.at.sun, sun);
    for (const s of Object.values(mesh)) {
      if (!s.n || (s.kind === 3 && !catcher)) continue;
      gl.uniform1i(pr.at.kind, s.kind); gl.bindVertexArray(s.vao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, s.size, s.n);
    }
  };
  return {
    begin() { for (const s of Object.values(mesh)) s.n = 0; },
    // size는 반쪽 길이 [x, y, z], round는 모서리 둥글기(box·ball만), glow는 스스로 빛나는 정도(0~1)
    add(name, m, size, round, color, glow = 0) {
      const s = mesh[name];
      if (s.data.length < (s.n + 1) * 24) { const more = new Float32Array(s.data.length * 2); more.set(s.data); s.data = more; }
      const c = typeof color === 'string' ? sceneColor(color) : color, i = s.n++ * 24;
      s.data.set(m, i);
      s.data.set([size[0], size[1], size[2], Math.min(round, size[0], size[1], size[2]), c[0], c[1], c[2], glow], i + 16);
    },
    end({ vp, eye }) {
      for (const s of Object.values(mesh)) if (s.n) { gl.bindBuffer(gl.ARRAY_BUFFER, s.each); gl.bufferData(gl.ARRAY_BUFFER, s.data.subarray(0, s.n * 24), gl.DYNAMIC_DRAW); }
      gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, box); gl.viewport(0, 0, wide, wide); gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.bindTexture(gl.TEXTURE_2D, null);
      draw(cast, sunLook, eye, false);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      draw(main, vp, eye, true);
      gl.bindVertexArray(null);
    },
    drop() { gl.getExtension('WEBGL_lose_context')?.loseContext(); },
  };
}
