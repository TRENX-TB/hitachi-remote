/* ------------------------------ the unit's picture and its air ------------------------------
   The louver and the air are drawn on two canvases from the renders, coloured by mode and paced by fan speed, so the
   page's DOM never changes per frame. */
let UNIT_META = UNIT_VIEWS.front;   // the view the unit is shown in
const AirViz = (() => {
  const PAL = {   // [core, edge] per theme
    cool: { dark: [[150, 222, 255], [40, 150, 255]], light: [[70, 165, 255], [10, 110, 225]], glow: '64 166 255' },
    heat: { dark: [[255, 214, 140], [255, 120, 30]], light: [[255, 160, 70], [235, 95, 15]], glow: '255 140 40' },
    dry: { dark: [[170, 240, 232], [48, 176, 199]], light: [[70, 200, 210], [20, 148, 166]], glow: '48 190 205' },
    fan: { dark: [[230, 233, 240], [150, 154, 162]], light: [[150, 158, 170], [105, 112, 124]], glow: '150 154 162' },
  };
  const SPEED = { quiet: 0.45, low: 0.72, medium: 1, high: 1.42, auto: 1 };
  const v = { level: 0, ph: 0, wp: 0, nx: [0, 0], vis: false, kind: null, speed: 1, idle: false, swing: false, sph: 0, open: false, slot: null };
  let stage, img, canvas, ctx, raf = 0, lastT = 0;
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const dark = () => document.documentElement.classList.contains('dark');
  const mix = (a, b, k) => a.map((x, i) => Math.round(x + (b[i] - x) * k));
  function kindOf(u) {
    if (!u || !u.power || !u.online) return null;
    let m = u.leaveHome ? 'heat' : u.mode;
    if (m === 'auto') m = u.indoorTemp == null ? 'fan' : u.indoorTemp > u.target + 0.3 ? 'cool' : u.indoorTemp < u.target - 0.3 ? 'heat' : 'fan';
    return PAL[m] ? m : 'fan';
  }

  // sprite frames, 4.7° of flap each: closed 0 → level ~19 → open for cooling 21 → angled down for heating 30 → fully down 31
  const MAX_F = 31, OPEN_COOL = 21, OPEN_HEAT = 30, SW_MID = 23, SW_AMP = 7.5;
  const SW_PERIOD = { slow: 16000, normal: 10000, fast: 6000 };   // one full swing, down and back (ms)
  let off, oc, nb, nc, ucv, uctx, sheet = null, facing = 'front';
  const sheets = {};
  function sheetFor(name) {
    const src = UNIT_VIEWS[name].sprite;
    if (!sheets[src]) { const im = new Image(); sheets[src] = { im, ok: false }; im.onload = () => { sheets[src].ok = true; if (UNIT_META.sprite === src) { sheet = im; drawUnit(); kick(); } }; im.src = src; }
    return sheets[src].ok ? sheets[src].im : null;
  }
  /* which way the unit faces: swap the render (or mirror it), the geometry the air uses and the box's shape */
  function setFacing(name) {
    if (!UNIT_VIEWS[name]) name = 'front';
    if (name === facing && sheet) return;
    facing = name; UNIT_META = UNIT_VIEWS[name];
    sheet = sheetFor(name);
    img.style.aspectRatio = String(UNIT_META.aspect);
    img.classList.toggle('front', name === 'front');
    const pw = img.querySelector('.ac-pwr');
    Object.assign(pw.style, { left: `${UNIT_META.led[0] * 100}%`, top: `${UNIT_META.led[1] * 100}%` });
    v.sdx = null;
    resize();
  }

  /* The unit is drawn on its own canvas from the pre-rendered frames. The louver position is a float that
     follows its target on a smooth spring, and neighbouring frames are cross-faded, so opening, closing and
     swinging move at the display's full frame rate (120 Hz on ProMotion screens). */
  function init() {
    stage = $i('ac-stage'); img = $i('ac-img'); canvas = $i('ac-air');
    glx = /[?&]air=2d\b/.test(location.search) ? null : mkGL(canvas);
    if (!glx) ctx = canvas.getContext('2d'); else canvas.classList.add('gl');
    ucv = $i('ac-unitcv'); uctx = ucv.getContext('2d');
    if (!glx) { off = document.createElement('canvas'); oc = off.getContext('2d'); nb = document.createElement('canvas'); nc = nb.getContext('2d'); }
    new IntersectionObserver((es) => { v.vis = es[0].isIntersecting; kick(); }, { threshold: 0.01 }).observe(stage);
    new ResizeObserver(resize).observe(stage);
    setFacing('front');
  }
  function resize() {
    if (!stage) return;
    const r = stage.getBoundingClientRect(), ir = img.getBoundingClientRect();
    if (!r.width) return;
    // measured while the screen or the card is still zooming in, everything comes out a little small: scale it back
    const laid = parseFloat(getComputedStyle(stage).width), k = Math.abs(laid - r.width) < 0.1 ? 1 : laid / r.width;
    const dpr = Math.min(2, devicePixelRatio || 1), W = r.width * k, H = r.height * k;
    const box = { x: (ir.left - r.left) * k, y: (ir.top - r.top) * k, w: ir.width * k, h: ir.height * k };
    const fit = (c, w, h) => { w = Math.round(w); h = Math.round(h); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } };
    fit(canvas, W * dpr, H * dpr); fit(ucv, box.w * dpr, box.h * dpr);
    if (off) { fit(off, W, H); fit(nb, W, H); }
    Object.assign(v, { dpr, W, H, box });
    drawUnit();
    if (!raf) draw(performance.now(), 0);
  }

  function target() {
    if (!v.on) return 0;
    if (!v.swing) return v.openF || OPEN_COOL;
    return SW_MID + SW_AMP * Math.sin(v.sph || 0);
  }
  /* The flap moves like the real one: a slow motor, easing in and out, never snapping.
     Its speed is capped (about 20° a second); it accelerates gently and slows down as it arrives.
     While swinging, the swing phase only ever moves forward, so changing the swing speed never jumps. */
  function stepLouver(now, dt) {
    if (!dt) { if (v.f == null) { v.f = target(); v.fv = 0; } return; }
    const period = SW_PERIOD[v.swSpeed] || SW_PERIOD.normal;
    if (v.swing && v.on) v.sph = (v.sph || 0) + (dt * 2 * Math.PI * 1000) / period;
    const goal = target();
    const swingV = v.swing ? (1.3 * SW_AMP * 2 * Math.PI * 1000) / period : 0;
    const vmax = Math.max(4.3, swingV), amax = v.swing ? Math.max(7, 1.4 * SW_AMP * Math.pow((2 * Math.PI * 1000) / period, 2)) : 6;
    const want = Math.max(-vmax, Math.min(vmax, (goal - v.f) * (v.swing ? 5 : 2.4)));
    v.fv += Math.max(-amax * dt, Math.min(amax * dt, want - v.fv));
    v.f = Math.max(0, Math.min(MAX_F, v.f + v.fv * dt));
    // arrive: once the flap is within a hair of where it is going and nearly still, it is there (no endless creeping)
    if (!(v.swing && v.on) && Math.abs(goal - v.f) < 0.012 && Math.abs(v.fv) < 0.08) { v.f = goal; v.fv = 0; }
  }
  function drawUnit() {
    if (!uctx || !sheet || v.f == null) return;
    v.fd = v.f;
    const n = UNIT_META.tip.length, fh = sheet.height / n, fw = sheet.width;
    uctx.setTransform(1, 0, 0, 1, 0, 0);
    uctx.globalCompositeOperation = 'source-over'; uctx.globalAlpha = 1;
    uctx.clearRect(0, 0, ucv.width, ucv.height);
    if (UNIT_META.mirror) uctx.setTransform(-1, 0, 0, 1, ucv.width, 0);
    let i = Math.min(n - 1, Math.floor(v.f)), a = v.f - i;
    // within 2% of a whole frame, draw just that frame: a blend with a near-zero share is invisible, costs a second
    // draw, and some browsers render such a faint additive layer wrongly (the unit washed out to white)
    if (a > 0.98 && i + 1 < n) { i += 1; a = 0; } else if (a < 0.02) a = 0;
    /* a true cross-fade: (1−a)·this frame + a·next frame, added together. Drawing one over the other instead
       would thicken every soft, see-through pixel (the shadow on the wall) mid-blend and make it flicker. */
    if (a > 0.002 && i + 1 < n) {
      uctx.globalAlpha = 1 - a;
      uctx.drawImage(sheet, 0, i * fh, fw, fh, 0, 0, ucv.width, ucv.height);
      uctx.globalCompositeOperation = 'lighter'; uctx.globalAlpha = a;
      uctx.drawImage(sheet, 0, (i + 1) * fh, fw, fh, 0, 0, ucv.width, ucv.height);
      uctx.globalCompositeOperation = 'source-over'; uctx.globalAlpha = 1;
    } else uctx.drawImage(sheet, 0, i * fh, fw, fh, 0, 0, ucv.width, ucv.height);
  }

  function update(u, slot) {
    if (!stage) return;
    const on = !!(u.power && u.online);
    const swing = on && !!u.swing && u.swing !== 'off';
    if (swing && !v.swing) v.sph = Math.asin(Math.max(-1, Math.min(1, ((v.f == null ? OPEN_COOL : v.f) - SW_MID) / SW_AMP)));   // join the swing where the flap is now
    v.on = on; v.swing = swing;
    v.swSpeed = u.swingSpeed || 'normal';
    v.openF = kindOf(u) === 'heat' ? OPEN_HEAT : OPEN_COOL;   // like the real unit: level for cooling, angled down for heating
    setFacing(u.facing || 'front');
    if (slot !== v.slot) { v.slot = slot; v.f = target(); v.fv = 0; v.level = 0; v.sdx = null; drawUnit(); }
    v.open = on;
    stage.classList.toggle('on', on);
    stage.classList.toggle('offline', !u.online && !u.connecting);
    $i('ac-eco').classList.toggle('show', on && !!u.eco);
    $i('ac-pow').classList.toggle('show', on && !!u.powerful);
    const k = kindOf(u);
    const pal = PAL[k || (u.mode === 'heat' ? 'heat' : u.mode === 'cool' ? 'cool' : u.mode === 'dry' ? 'dry' : 'fan')];
    setVar(stage, '--glow', pal.glow);
    v.kind = k;
    v.idle = u.compressor === 'idle' && k !== 'fan';
    v.speed = (SPEED[u.fan] || 1) * (u.powerful ? 1.45 : 1) * (u.eco ? 0.82 : 1);
    v.auto = u.fan === 'auto';
    kick();
  }

  function frame() { return v.f || 0; }
  function geometry(now, dt) {
    const b = v.box, f = frame(), i = Math.min(MAX_F - 1, Math.floor(f)), a = f - i;
    const T = UNIT_META.tip, lerp = (p, q) => [p[0] + (q[0] - p[0]) * a, p[1] + (q[1] - p[1]) * a];
    const P = (p) => ({ x: b.x + p[0] * b.w, y: b.y + p[1] * b.h });
    const t0 = P(lerp(T[i][0], T[i + 1][0])), t1 = P(lerp(T[i][1], T[i + 1][1])), h0 = P(UNIT_META.hinge[0]), h1 = P(UNIT_META.hinge[1]);
    /* Which way the air goes on screen. It leaves square to the outlet, downward into the open room, and leans the
       way the flap points: thrown further forward with the flap level, almost straight down with it lowered.
       (Following the flap's own direction on screen is wrong in the three-quarter views: there it runs along the
       unit, so the air slid sideways behind the casing and only wisps showed at the end.) */
    let ax = t1.x - t0.x, ay = t1.y - t0.y; const al = Math.hypot(ax, ay) || 1; ax /= al; ay /= al;
    let nx = -ay, ny = ax; if (ny < 0) { nx = -nx; ny = -ny; }
    const cx0 = (t0.x + t1.x - h0.x - h1.x) / 2, cy0 = (t0.y + t1.y - h0.y - h1.y) / 2;
    const fwd = Math.abs(ax * cx0 + ay * cy0) < 2 ? 0 : Math.sign(ax * cx0 + ay * cy0);
    const down = Math.max(0, Math.min(1, (f - 16) / 14)), lean = fwd * (0.6 - 0.5 * down);
    let dx = nx + ax * lean, dy = ny + ay * lean;
    const n = Math.hypot(dx, dy) || 1; dx /= n; dy /= n;
    // the air follows the flap closely (a touch of lag smooths the swing without detaching it)
    if (v.sdx == null || !dt) { v.sdx = dx; v.sdy = dy; } else { const k = Math.min(1, dt * 5); v.sdx += (dx - v.sdx) * k; v.sdy += (dy - v.sdy) * k; }
    const m = Math.hypot(v.sdx, v.sdy) || 1;
    return { f: Math.round(f), t0, t1, dx: v.sdx / m, dy: v.sdy / m, down, open: f >= 8 || v.swing };
  }


  /* ------------------------------------------------------------------------------------------------------------
     The air, drawn by the GPU. One fragment shader computes the whole plume per pixel (three soft sheets of air,
     the travelling bands, the drifting turbulence, the glow along the outlet and the streamlines), so it is
     identical in every browser, soft-edged by construction (Safari has no canvas blur), and costs one draw call a
     frame. The canvas drawing further down stays as the fallback for a device without WebGL. */
  const AIR_VS = 'attribute vec2 a; void main(){ gl_Position = vec4(a, 0.0, 1.0); }';
  const AIR_FS = `precision highp float;
uniform vec3 uRes;            // stage width, height (CSS px), device pixel ratio
uniform vec4 uOut;            // outlet ends P0, P1
uniform vec4 uFlow;           // flow direction, box x, box width
uniform vec4 uT;              // band phase, wobble phase, noise drift 0, noise drift 1
uniform vec4 uK;              // level, size, length factor, dark (1) or light (0)
uniform vec3 uCore; uniform vec3 uEdge;
uniform sampler2D uData; uniform sampler2D uNoise;
float dec(vec4 t){ return (t.r * 65280.0 + t.g * 255.0) / 65535.0; }
float bands(float p, float seed){
  float ph = uT.x + seed, b = 0.0;
  for (int j = 0; j < 3; j++) { float d = p - fract(ph + float(j) / 3.0); b += exp(-d * d / 0.014); }
  return 0.7 + 0.4 * min(1.0, b);
}
float fade(float p){ return pow(max(1.0 - p, 0.0), 1.35) * min(1.0, 0.6 + p * 4.0); }
float soft(float x, float s){ return smoothstep(-1.9 * s, 1.9 * s, x); }
void over(inout vec4 acc, vec3 c, float a){ if (uK.w > 0.5) { acc.rgb += c * a; acc.a += a; } else { acc.rgb = c * a + acc.rgb * (1.0 - a); acc.a = a + acc.a * (1.0 - a); } }
void main(){
  vec2 p = vec2(gl_FragCoord.x, uRes.y * uRes.z - gl_FragCoord.y) / uRes.z;
  float size = uK.y, lvl = uK.x;
  // nothing is drawn over the unit: its lower outline, per column
  float sx = (p.x - uFlow.z) / uFlow.w;
  float silY = (sx >= 0.0 && sx <= 1.0) ? dec(texture2D(uData, vec2((sx * 63.0 + 0.5) / 64.0, 0.25))) * uRes.y : 0.0;
  float below = silY > 0.01 ? smoothstep(silY + 0.4, silY + 1.6, p.y) : 1.0;
  if (below <= 0.0) { gl_FragColor = vec4(0.0); return; }
  vec2 P0 = uOut.xy, P1 = uOut.zw, d = uFlow.xy;
  vec2 a = P1 - P0; float al = max(length(a), 1.0); a /= al;
  float det = a.x * d.y - a.y * d.x; det = (det < 0.0 ? -1.0 : 1.0) * max(abs(det), 0.25);
  vec2 r = p - P0;
  float alpha = (r.x * d.y - r.y * d.x) / det;      // along the outlet
  float beta0 = (a.x * r.y - a.y * r.x) / det;      // downstream from the chord P0-P1
  float tt = clamp(alpha / al, 0.0, 1.0);
  float beta = beta0 - (dec(texture2D(uData, vec2((tt * 63.0 + 0.5) / 64.0, 0.75))) * 256.0 - 128.0);   // … from the real outlet edge
  vec2 m = (P0 + P1) * 0.5;
  float along = dot(p - m, d), across = dot(p - m, vec2(-d.y, d.x));
  float k = abs(det);
  vec4 body = vec4(0.0);
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float len = (115.0 + 26.0 * fi) * size * uK.z;
    float spread = (34.0 + 26.0 * fi) * size * 1.25 * (1.0 + 0.05 * sin(uT.y * 0.5 + fi * 2.1));
    float q = clamp(beta / len, 0.0, 1.3);
    float ex = spread * q * q;
    float lat = min(alpha + ex, al + ex - alpha) * k;
    float tl = clamp((alpha + ex) / (al + 2.0 * ex), 0.0, 1.0);
    float end = len * (1.0 + 0.24 * tl * (1.0 - tl)) - beta;
    float s = 6.0 * size;
    float mask = soft(lat, s) * soft(end, s) * step(-6.0 * size, beta);
    float pg = clamp(along / (1.12 * len), 0.0, 1.0);
    float al2 = (i == 0 ? 0.47 : i == 1 ? 0.32 : 0.21) * lvl * fade(pg) * bands(pg, fi * 0.37) * mask;
    vec3 c = mix(uCore, uEdge, pg);
    body.rgb = c * al2 + body.rgb * (1.0 - al2); body.a = al2 + body.a * (1.0 - al2);
  }
  // moving turbulence: two layers of cloud noise, stretched along the flow, drifting downstream at different speeds
  float n0 = texture2D(uNoise, vec2(along / 2.6 - uT.z, across / 0.9) / 256.0).r;
  float n1 = texture2D(uNoise, vec2(along / 1.6 - uT.w, across / 0.6 - 97.0) / 256.0).r;
  body *= n1 * 0.6 + n0 * (1.0 - n1 * 0.6);
  vec4 acc = vec4(0.0);
  over(acc, body.a > 0.0001 ? body.rgb / body.a : vec3(0.0), body.a);
  // the air leaving the unit: a soft glow right along the outlet
  float gw = exp(-(beta * beta) / (120.0 * size * size)) * soft(min(alpha, al - alpha) * k + 8.0 * size, 5.0 * size);
  over(acc, uCore, (uK.w > 0.5 ? 0.3 : 0.26) * lvl * gw);
  // a few faint streamlines fanning out from it
  for (int i = 0; i < 5; i++) {
    float f = 0.1 + float(i) * 0.2, sp = (f - 0.5) * 2.0;
    float len = (120.0 + 14.0 * abs(sp)) * size * uK.z;
    float q = (beta + 3.0 * size) / len;
    float wave = sin(uT.y * 0.35 + float(i) * 1.7) * 2.5 * size;
    float l = f * al + sp * size * (60.0 * q * q * (1.0 - q) + 57.5 * q * q * q) + wave * q * q;
    float w = 1.0 - smoothstep(0.2 * size, 1.9 * size, abs(alpha - l) * k);
    float qc = clamp(q, 0.0, 1.0);
    float la = (uK.w > 0.5 ? 0.2 : 0.15) * lvl * fade(qc) * bands(qc, 0.13 * float(i)) * w * step(0.0, q) * step(q, 1.0);
    over(acc, mix(uCore, uEdge, qc), la);
  }
  acc *= below;
  gl_FragColor = vec4(min(acc.rgb, vec3(1.0)), min(acc.a, 1.0));
}`;
  let glx = null;
  function mkGL(cv) {
    try {
      const gl = cv.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true, powerPreference: 'low-power' });
      if (!gl) return null;
      const sh = (t, src) => { const o = gl.createShader(t); gl.shaderSource(o, src); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
      const pr = gl.createProgram();
      gl.attachShader(pr, sh(gl.VERTEX_SHADER, AIR_VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, AIR_FS)); gl.linkProgram(pr);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
      gl.useProgram(pr);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(pr, 'a'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      const U = {}; ['uRes', 'uOut', 'uFlow', 'uT', 'uK', 'uCore', 'uEdge', 'uData', 'uNoise'].forEach((n) => { U[n] = gl.getUniformLocation(pr, n); });
      const tex = (unit, wrap) => {
        const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
        return t;
      };
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      const data = new Uint8Array(64 * 2 * 4);
      tex(0, gl.CLAMP_TO_EDGE); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 64, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
      tex(1, gl.REPEAT); gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 256, 256, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, noiseBytes());
      gl.uniform1i(U.uData, 0); gl.uniform1i(U.uNoise, 1);
      gl.activeTexture(gl.TEXTURE0);
      gl.clearColor(0, 0, 0, 0);
      cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); glx = null; });
      cv.addEventListener('webglcontextrestored', () => { glx = mkGL(cv); kick(); });
      return { gl, U, data };
    } catch (e) { return null; }
  }
  function paintGL(geo, E, core, edge, lvl, size, lenK, dk) {
    const { gl, U, data } = glx, W = v.W, H = v.H, b = v.box;
    const P0 = E[0], P1 = E[E.length - 1];
    // row 0: the unit's lower outline across its box · row 1: how far the real outlet edge sits downstream of the chord P0–P1
    const S = UNIT_META.silhouette[geo.f] || UNIT_META.silhouette[UNIT_META.silhouette.length - 1], N = S.length - 1;
    for (let i = 0; i < 64; i++) {
      const sx = (i / 63) * N, k0 = Math.min(N - 1, Math.floor(sx)), u = sx - k0;
      const y0 = S[k0][1] ? b.y + S[k0][1] * b.h + 1 : 0, y1 = S[k0 + 1][1] ? b.y + S[k0 + 1][1] * b.h + 1 : 0;
      const q = Math.max(0, Math.min(65535, Math.round(((y0 + (y1 - y0) * u) / H) * 65535)));
      data[i * 4] = q >> 8; data[i * 4 + 1] = q & 255;
    }
    let ax = P1.x - P0.x, ay = P1.y - P0.y; const al = Math.hypot(ax, ay) || 1; ax /= al; ay /= al;
    let det = ax * geo.dy - ay * geo.dx; det = (det < 0 ? -1 : 1) * Math.max(Math.abs(det), 0.25);
    const M = E.length - 1;
    for (let i = 0; i < 64; i++) {
      const f = (i / 63) * M, j = Math.min(M - 1, Math.floor(f)), u = f - j;
      const x = E[j].x + (E[j + 1].x - E[j].x) * u - P0.x, y = E[j].y + (E[j + 1].y - E[j].y) * u - P0.y;
      const beta = (ax * y - ay * x) / det;
      const q = Math.max(0, Math.min(65535, Math.round(((beta + 128) / 256) * 65535)));
      data[256 + i * 4] = q >> 8; data[256 + i * 4 + 1] = q & 255;
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 64, 2, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.uniform3f(U.uRes, W, H, canvas.width / W);
    gl.uniform4f(U.uOut, P0.x, P0.y, P1.x, P1.y);
    gl.uniform4f(U.uFlow, geo.dx, geo.dy, b.x, b.w);
    gl.uniform4f(U.uT, v.ph % 1, v.wp % (4 * Math.PI * 20), (v.nx[0] % 256) , (v.nx[1] % 256));
    gl.uniform4f(U.uK, lvl, size, lenK, dk ? 1 : 0);
    gl.uniform3f(U.uCore, core[0] / 255, core[1] / 255, core[2] / 255);
    gl.uniform3f(U.uEdge, edge[0] / 255, edge[1] / 255, edge[2] / 255);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  // tileable cloud noise, one byte a point
  function noiseBytes() {
    const N = 256, out = new Uint8Array(N * N);
    const octs = [[4, 0.45], [8, 0.3], [16, 0.17], [32, 0.08]];
    const grids = octs.map(([f]) => Float32Array.from({ length: f * f }, () => Math.random()));
    const sm = (x) => x * x * (3 - 2 * x);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      let val = 0;
      for (let o = 0; o < 4; o++) {
        const f = octs[o][0], G = grids[o], fx = (x / N) * f, fy = (y / N) * f, ix = Math.floor(fx), iy = Math.floor(fy), tx = sm(fx - ix), ty = sm(fy - iy);
        const at = (p, q) => G[(q % f) * f + (p % f)];
        const top = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * tx, bot = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * tx;
        val += (top + (bot - top) * ty) * octs[o][1];
      }
      out[y * N + x] = Math.round(255 * (0.18 + 0.82 * Math.max(0, Math.min(1, (val - 0.28) * 2.4))));
    }
    return out;
  }

  /* the same field as a picture for the canvas version, stretched along the flow to give the air its streaky, turbulent texture */
  let noiseCv = null;
  function noise() {
    if (noiseCv) return noiseCv;
    const N = 256, c = document.createElement('canvas'); c.width = c.height = N;
    const g = c.getContext('2d'), im = g.createImageData(N, N);
    noiseBytes().forEach((n, i) => { im.data.set([255, 255, 255, n], i * 4); });
    g.putImageData(im, 0, 0);
    /* Pre-tile it into one big sheet (5 × 4 tiles, copied pixel-for-pixel, so it is seamless) and draw that as a
       single image. A repeating canvas pattern drawn scaled and rotated leaves a hairline at every tile edge on
       iOS Safari, which showed as a dark line running across the air. */
    const big = document.createElement('canvas'); big.width = N * 5; big.height = N * 4;
    const bg = big.getContext('2d');
    for (let ty = 0; ty < 4; ty++) for (let tx = 0; tx < 5; tx++) bg.drawImage(c, tx * N, ty * N);
    return (noiseCv = big);
  }

  /* every moving part of the air is driven by phases that only ever grow (advanced by dt × speed each frame),
     so changing the fan speed changes how fast the air moves — never which way */
  function flowGradient(c, x0, y0, x1, y1, c0, c1, base, seed) {
    const g = c.createLinearGradient(x0, y0, x1, y1);
    const phase = v.ph + seed;
    for (let i = 0; i <= 18; i++) {
      const p = i / 18;
      const fade = Math.pow(1 - p, 1.35) * Math.min(1, 0.6 + p * 4);   // strongest where it leaves the unit, long soft tail
      let band = 0;
      for (let j = 0; j < 3; j++) { const d = p - ((phase + j / 3) % 1); band += Math.exp(-(d * d) / 0.014); }
      g.addColorStop(p, `rgba(${mix(c0, c1, p)},${Math.min(1, base * fade * (0.7 + 0.4 * Math.min(1, band))).toFixed(3)})`);
    }
    return g;
  }
  function clipBelowUnit(c, f) {
    const b = v.box, S = UNIT_META.silhouette[f] || UNIT_META.silhouette[UNIT_META.silhouette.length - 1];
    c.beginPath(); c.moveTo(0, 0); c.lineTo(b.x, 0);
    for (const [sx, sy] of S) c.lineTo(b.x + sx * b.w, sy ? b.y + sy * b.h + 1 : 0);
    c.lineTo(b.x + b.w, 0); c.lineTo(v.W, 0); c.lineTo(v.W, v.H); c.lineTo(0, v.H); c.closePath();
    c.clip();
  }

  /* the unit's visible lower outline (from the pre-rendered silhouettes, blended between frames) under the flap */
  function outlet(geo) {
    const b = v.box, f = frame(), i = Math.min(MAX_F - 1, Math.floor(f)), a = f - i;
    const S0 = UNIT_META.silhouette[i], S1 = UNIT_META.silhouette[i + 1] || S0, N = S0.length - 1;
    const at = (S, k, u) => { const p = S[k][1], q = S[k + 1][1]; return !p ? q : !q ? p : p + (q - p) * u; };
    const bottomAt = (x) => {
      const sx = Math.max(0, Math.min(1, (x - b.x) / b.w)) * N, k = Math.min(N - 1, Math.floor(sx)), u = sx - k;
      const y0 = at(S0, k, u), y1 = at(S1, k, u) || y0;
      return y0 ? b.y + (y0 + (y1 - y0) * a) * b.h : null;
    };
    const pts = [];
    for (let j = 0; j <= 14; j++) { const x = geo.t0.x + (geo.t1.x - geo.t0.x) * (j / 14), y = bottomAt(x); if (y != null) pts.push({ x, y: y - 1 }); }
    return pts;
  }
  function draw(t, dt) {
    const W = v.W, H = v.H;
    if ((!ctx && !glx) || !W) return false;
    if (glx) glx.gl.clear(glx.gl.COLOR_BUFFER_BIT);
    else { ctx.setTransform(v.dpr, 0, 0, v.dpr, 0, 0); ctx.clearRect(0, 0, W, H); }
    const geo = geometry(t, dt);
    const flowing = !!(v.kind && geo.open && v.open);
    if (dt) v.level = (v.level || 0) + ((flowing ? 1 : 0) - (v.level || 0)) * Math.min(1, dt * (flowing ? 1.6 : 4));
    else v.level = flowing ? 1 : 0;
    if (v.level < 0.01) return false;
    if (v.kind) v.lastKind = v.kind;
    const dk = dark(), kind = v.kind || v.lastKind || 'fan';
    let [core, edge] = PAL[kind][dk ? 'dark' : 'light'];
    if (v.idle) { const f = PAL.fan[dk ? 'dark' : 'light']; core = mix(core, f[0], 0.55); edge = mix(edge, f[1], 0.55); }
    // the colour (and its strength) eases from one mode to the next instead of switching in a single frame
    const tgt = [...core, ...edge, dk ? (kind === 'heat' ? 0.8 : 1) : 0.9];
    if (!v.col || !dt || v.colDk !== dk) v.col = tgt; else { const e = Math.min(1, dt * 3.5); v.col = v.col.map((c, i) => c + (tgt[i] - c) * e); }
    v.colDk = dk; core = v.col.slice(0, 3); edge = v.col.slice(3, 6);
    const k = v.speed * (v.auto ? 0.92 + 0.18 * Math.sin(t * 0.0009) : 1);
    if (dt) { v.ph = (v.ph + dt * (0.22 + 0.3 * k)) % 1e4; v.wp += dt * (0.6 + k); v.nx[0] += dt * 55 * (0.5 + 0.6 * k); v.nx[1] += dt * 32 * (0.5 + 0.6 * k); }
    const size = H / 240, lvl = v.level * v.col[6];
    // every mode is drawn the same size and shape: only the colour (and the pace, from the fan speed) changes
    const spreadK = 1.25;
    // a level flap throws the air further; lowered, it falls shorter (so a swing reads from the front too)
    const lenK = 1.1 * (0.8 + 0.18 * Math.min(1.6, k)) * (1.1 - 0.2 * (geo.down || 0));
    /* The air comes out of the outlet: it starts exactly on the unit's visible lower edge, across the width of
       the flap, so it is always attached to the unit wherever the flap is, and flows away in the flap's direction. */
    const E = outlet(geo), P0 = E[0], P1 = E[E.length - 1];
    if (!P0 || E.length < 2) return true;
    if (glx) { paintGL(geo, E, core, edge, lvl, size, lenK, dk); return true; }
    const mx = (P0.x + P1.x) / 2, my = (P0.y + P1.y) / 2;
    let ax = P1.x - P0.x, ay = P1.y - P0.y; const al = Math.hypot(ax, ay) || 1; ax /= al; ay /= al;   // along the outlet
    const edgePath = (c) => { c.moveTo(E[0].x, E[0].y); for (let j = 1; j < E.length; j++) c.lineTo(E[j].x, E[j].y); };

    // 1. the body of air: layered sheets from the outlet, drawn offscreen …
    oc.setTransform(1, 0, 0, 1, 0, 0);
    oc.globalCompositeOperation = 'source-over';
    oc.clearRect(0, 0, off.width, off.height);
    oc.save();
    clipBelowUnit(oc, geo.f);
    oc.filter = `blur(${Math.round(6 * size)}px)`;   // no hard edges: air has none
    for (let i = 0; i < 3; i++) {
      const len = (115 + 26 * i) * size * lenK, spread = (34 + 26 * i) * size * spreadK;
      const wob = Math.sin(v.wp * 0.5 + i * 2.1) * 3 * size;   // a slow breathing of the sheet's width, not a sway
      const ox = geo.dx * len, oy = geo.dy * len;
      const f0 = { x: P0.x + ox - ax * spread, y: P0.y + oy - ay * spread + wob }, f1 = { x: P1.x + ox + ax * spread, y: P1.y + oy + ay * spread - wob };
      const ex = mx + ox * 1.12, ey = my + oy * 1.12;
      oc.beginPath();
      edgePath(oc);
      oc.lineTo(P1.x, P1.y - 6 * size);   // a little above the edge (hidden by the clip) so the sheet meets the unit with no gap
      oc.bezierCurveTo(P1.x + ox * 0.45, P1.y + oy * 0.45, f1.x - ax * spread * 0.4, f1.y - oy * 0.25, f1.x, f1.y);
      oc.quadraticCurveTo(ex, ey + 14 * size, f0.x, f0.y);
      oc.bezierCurveTo(f0.x + ax * spread * 0.4, f0.y - oy * 0.25, P0.x + ox * 0.45, P0.y + oy * 0.45, P0.x, P0.y - 6 * size);
      oc.closePath();
      oc.fillStyle = flowGradient(oc, mx, my, ex, ey, core, edge, [0.44, 0.3, 0.19][i] * lvl, i * 0.37);
      oc.fill();
    }
    oc.filter = 'none';
    oc.restore();
    // … then given a moving, turbulent texture: two layers of cloud noise drifting downstream at different speeds
    const ang = Math.atan2(geo.dy, geo.dx), field = noise();
    nc.setTransform(1, 0, 0, 1, 0, 0); nc.globalCompositeOperation = 'source-over';
    nc.clearRect(0, 0, nb.width, nb.height);
    [[2.6, 0.9, 1], [1.6, 0.6, 0.6]].forEach(([sx, sy, a], j) => {
      nc.save();
      nc.globalAlpha = a;
      nc.translate(mx, my); nc.rotate(ang); nc.scale(sx, sy);   // pinned at the outlet: turning with the flap barely moves it there
      nc.translate((v.nx[j] % 256) - 256, j * 97);   // only ever +x: downstream, away from the unit
      nc.drawImage(field, -512, -512);   // same placement as the old repeating fill, but one image: no tile seams
      nc.restore();
    });
    oc.globalCompositeOperation = 'destination-in';
    oc.drawImage(nb, 0, 0);
    oc.globalCompositeOperation = 'source-over';
    ctx.globalCompositeOperation = dk ? 'lighter' : 'source-over';
    ctx.drawImage(off, 0, 0, W, H);

    // 2. a soft glow right along the outlet (the air leaving the unit) and a few faint streamlines from it
    ctx.save();
    clipBelowUnit(ctx, geo.f);
    ctx.filter = `blur(${Math.round(5 * size)}px)`;
    ctx.beginPath(); edgePath(ctx);
    ctx.lineWidth = 12 * size; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = `rgba(${core},${(dk ? 0.34 : 0.26) * lvl})`;
    ctx.stroke();
    ctx.filter = 'none';
    for (let i = 0; i < 5; i++) {
      const f = 0.1 + (i / 4) * 0.8, spread = (f - 0.5) * 2;
      const q = E[Math.round(f * (E.length - 1))], sx = q.x, sy = q.y;
      const len = (120 + 14 * Math.abs(spread)) * size * lenK;
      const wave = Math.sin(v.wp * 0.35 + i * 1.7) * 2.5 * size;
      const ox = geo.dx * len, oy = geo.dy * len;
      const lx = sx + ox + ax * spread * 46 * size * spreadK + wave, ly = sy + oy + ay * spread * 46 * size * spreadK;
      ctx.beginPath();
      ctx.moveTo(sx, sy - 3 * size);
      ctx.bezierCurveTo(sx + ox * 0.35, sy + oy * 0.35, sx + ox * 0.7 + ax * spread * 20 * size - wave * 0.6, sy + oy * 0.75, lx, ly);
      ctx.strokeStyle = flowGradient(ctx, sx, sy, lx, ly, core, edge, (dk ? 0.3 : 0.26) * lvl, 0.13 * i);
      ctx.lineWidth = 1.2 * size;
      ctx.stroke();
    }
    ctx.restore();
    ctx.globalCompositeOperation = 'source-over';
    return true;
  }

  function loop(t) {
    raf = 0;
    const dt = Math.min(0.1, lastT ? (t - lastT) / 1000 : 0);   // a slow frame makes a bigger step, not a slower flap
    lastT = t;
    const active = v.vis && LG.screen === 'home' && !document.hidden;
    if (!active) { lastT = 0; return; }
    const rm = reduced();
    stepLouver(t, rm ? 0 : dt);
    if (rm) v.f = target();
    if (v.f !== v.fd) drawUnit();   // the unit is only re-drawn while its flap is moving
    const airBusy = draw(t, rm ? 0 : dt);
    if (typeof GLens !== 'undefined' && GLens.ok) GLens.liveDirty();   // the glass shows the moving air when it is behind it
    const louverBusy = (v.swing && v.on) || Math.abs(target() - v.f) > 0.005 || Math.abs(v.fv || 0) > 0.005;
    if ((airBusy || louverBusy) && !rm) raf = requestAnimationFrame(loop); else lastT = 0;
  }
  function kick() { if (!raf && stage) { lastT = 0; raf = requestAnimationFrame(loop); } }
  document.addEventListener('visibilitychange', kick);
  LG.on('show', (s) => { if (s === 'home') { v.level = 0; resize(); kick(); } });   // the air fades back in
  new MutationObserver(() => kick()).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return { init, update };
})();
