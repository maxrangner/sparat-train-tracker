// The trains' drops further out, drawn by the page itself into the map (a MapLibre "custom layer"), not through a map
// source (Max's phones, 2026-12-02: Rewind at ×60 far out ran 8-9 and 14-16 frames a second; "Go" to this plan).
// Until then every moved dot went to the map's worker, which cut every tile the dot touched again, sent it back, and the
// map unpacked it and drew everything again: about 40 % of a Rewind frame (test browser, phone size, processor slowed 4×:
// 16 frames a second, 28 without the hand-over, 99 with the map not drawn again either; docs/look-and-screens.md
// "Rewind's frame rate far out"). Others do the same (MapLibre's performance thread, deck.gl, Mini Tokyo 3D).
//
// The look is the map's own drop layer's, worked out the same way: each drop the 64 px picture of its lateness (drawn by
// src/map.js, 16 px at size 1), its size by zoom (symbolSize), turned to the train's bearing on the map and lying flat on
// it (MapLibre's icon-rotation- and icon-pitch-alignment 'map': under tilt it shrinks with its distance as
// 0.5 + 0.5 × distance ÷ the middle's, MapLibre's symbol shader), the lower one on the screen over the higher
// (symbol-z-order 'auto'), a grey train's at 0.4, the selected train's none (its marker), none where models show. The
// corners are worked out here in full precision and handed over ready (four corners a drop, a few hundred drops), so
// every drop's place on the screen is known exactly as drawn: the page's labels (src/map.js placePastLabels) and taps use
// it, without asking the map.
//
// Where nothing of the map is drawn over the trains (light(), src/map.js) and the camera keeps still, the drops are drawn
// on a see-through canvas of their own over the map's (as the 3D trains close in, src/trains-3d.js): a moving train then
// costs a drawing of the drops alone (drawAlone), not of the whole map. Whenever the map draws, they are drawn in that
// same frame, so the two never show different moments.
//
// Rewind's trails (setTails) are drawn here too, under the drops (Max's Moto, 2026-12-02: with the trails on, Rewind
// stayed at 8-9 frames a second: the map took them in as a source in every frame and drew everything again; test
// browser 6 frames a second with them, 55 without): each line from clear at its tail to its lateness's colour at its
// train (0.45 halfway; MapLibre's line-gradient on line-progress, as the map's own trails layers had it), as wide as
// they were by zoom (tailWidth), its edge smoothed over a device pixel; where they bend, the two sides meet (mitred,
// at most twice the width). Close in, where the models show, they are drawn into the map's frames.
//
// createDotLayer({ pictures, hidden, off, light, onLost, size, tailColour, tailWidth }) -> a custom layer (id 'train-dots') with
//   set(features)    the trains to draw: GeoJSON point features (properties id, bearing, late, stale, ...);
//                    features() gives them back
//   drawAlone()      the drops moved, the camera not: drawn on their own canvas alone; false when the map must draw
//   dotsIn(box)      the features whose drop touches box ([[x0, y0], [x1, y1]] in page px; none: the whole screen),
//                    topmost first, as the map's queryRenderedFeatures answered (for taps, the hover, the tools)
//   placed()         Map id -> { x, y, f } where each train's drop was last drawn (page px)
//   setPictures()    the pictures changed (light/dark): taken again at the next drawing
//   setTails(lines)  Rewind's trails: GeoJSON line features (properties.late), each from its tail to its train
//   drawCount(), onOwn(), release()
// pictures() -> { ontime, some, late, unknown }: 64 × 64 canvases. hidden(id) -> true for the selected train. off() ->
// true where no drop shows (models). size(zoom) -> the drop's size (1 = 16 px). onLost(): the own canvas was lost or
// came back (the map draws again). tailColour(kind) -> '#rrggbb' (a lateness's colour now); tailWidth(zoom) -> px.

const PICTURE_PX = 64, PICTURE_RATIO = 4;   // the pictures' size and pixel ratio (as the map's addImage had them)
const KINDS = ['ontime', 'some', 'late', 'unknown'];
const PAD = 1;                              // transparent pixels round each picture in the sheet (no bleeding)
const CELL = PICTURE_PX + 2 * PAD;
// The tap area: the map's own (unseen) circle layer's, which taps asked until now: radius 3 px at zoom 4 to 7 px at
// zoom 10, and its 1 px edge.
const tapRadius = z => 3 + 4 * Math.min(1, Math.max(0, (z - 4) / 6)) + 1;
const OWN_IDLE_MS = 30000;                  // the own canvas let go after this long where it can't be used

const VERTEX = `#version 300 es
in vec4 a_pos; in vec3 a_tex;
out vec2 v_tex; out float v_alpha;
void main() { gl_Position = a_pos; v_tex = a_tex.xy; v_alpha = a_tex.z; }`;
const FRAGMENT = `#version 300 es
precision mediump float;
uniform sampler2D u_tex;
in vec2 v_tex; in float v_alpha;
out vec4 color;
void main() { color = texture(u_tex, v_tex) * v_alpha; }`;

// The trails: each corner already on the screen; v_side runs -1..1 across the line (its edge smoothed in the fragment),
// v_along 0..1 from its tail to its train.
const TAIL_VERTEX = `#version 300 es
in vec4 a_pos; in vec4 a_colour;
out vec3 v_rgb; out float v_along; out float v_side;
void main() { gl_Position = a_pos; v_rgb = a_colour.rgb; v_along = abs(a_colour.a) - 1.0; v_side = sign(a_colour.a); }`;
const TAIL_FRAGMENT = `#version 300 es
precision mediump float;
uniform float u_half; uniform float u_px;
in vec3 v_rgb; in float v_along; in float v_side;
out vec4 color;
void main() {
  float a = v_along < 0.5 ? v_along * 0.9 : 0.45 + (v_along - 0.5) * 1.1;
  float edge = clamp((u_half - abs(v_side) * (u_half + u_px)) / u_px + 0.5, 0.0, 1.0);
  color = vec4(v_rgb, 1.0) * a * edge;
}`;
const TAIL_FLOATS = 8;

const mercX = lon => (lon + 180) / 360;
const mercY = lat => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;
const R = Math.PI / 180;

export function createDotLayer({ pictures, hidden = () => false, off = () => false, light = () => false, onLost = null, size = () => 1,
  tailColour = () => '#888888', tailWidth = () => 3 }) {
  let map = null;
  let features = [];
  let tails = [];             // Rewind's trails (setTails)
  let tailData = null, tailIdx = null, tailHalf = 1.5;   // their corners as last placed
  let pictureVersion = 0;
  let last = null;            // the map's last frame: { matrix, key, own }
  let draws = 0;
  let placedNow = new Map();  // id -> { x, y, f }
  let order = [];             // the drops drawn, in drawing order: { f, x, y, kind, alpha, corners }
  let own = null;             // { canvas, gl, lost, dirty, idle }
  const res = new WeakMap();  // a drawing context -> its program, buffers, picture sheet

  // A drawing context's own things, made the first time it draws (and again after it was lost).
  function resourcesOf(gl) {
    let r = res.get(gl);
    if (r) return r;
    const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const program = gl.createProgram();
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    r = { program, pos: gl.getAttribLocation(program, 'a_pos'), tex: gl.getAttribLocation(program, 'a_tex'), sampler: gl.getUniformLocation(program, 'u_tex'),
      vao: gl.createVertexArray(), data: gl.createBuffer(), index: gl.createBuffer(), indexFor: 0, texture: gl.createTexture(), pictures: -1 };
    gl.bindVertexArray(r.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, r.data);
    gl.enableVertexAttribArray(r.pos);
    gl.vertexAttribPointer(r.pos, 4, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(r.tex);
    gl.vertexAttribPointer(r.tex, 3, gl.FLOAT, false, 28, 16);
    gl.bindVertexArray(null);
    const tp = gl.createProgram();
    gl.attachShader(tp, shader(gl.VERTEX_SHADER, TAIL_VERTEX));
    gl.attachShader(tp, shader(gl.FRAGMENT_SHADER, TAIL_FRAGMENT));
    gl.linkProgram(tp);
    r.tail = { program: tp, pos: gl.getAttribLocation(tp, 'a_pos'), colour: gl.getAttribLocation(tp, 'a_colour'),
      half: gl.getUniformLocation(tp, 'u_half'), px: gl.getUniformLocation(tp, 'u_px'), vao: gl.createVertexArray(), data: gl.createBuffer(), index: gl.createBuffer() };
    gl.bindVertexArray(r.tail.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, r.tail.data);
    gl.enableVertexAttribArray(r.tail.pos);
    gl.vertexAttribPointer(r.tail.pos, 4, gl.FLOAT, false, TAIL_FLOATS * 4, 0);
    gl.enableVertexAttribArray(r.tail.colour);
    gl.vertexAttribPointer(r.tail.colour, 4, gl.FLOAT, false, TAIL_FLOATS * 4, 16);
    gl.bindVertexArray(null);
    res.set(gl, r);
    return r;
  }
  // The four pictures side by side in one sheet, premultiplied as the map's own pictures are.
  function sheetInto(gl, r) {
    const sheet = document.createElement('canvas');
    sheet.width = CELL * KINDS.length; sheet.height = CELL;
    const g = sheet.getContext('2d'), pics = pictures();
    KINDS.forEach((k, i) => { if (pics[k]) g.drawImage(pics[k], i * CELL + PAD, PAD); });
    gl.bindTexture(gl.TEXTURE_2D, r.texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheet);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    r.pictures = pictureVersion;
  }

  const kindOf = p => (p.stale ? 'unknown' : KINDS.includes(p.late) ? p.late : 'unknown');
  const project = (m, x, y) => [m[0] * x + m[4] * y + m[12], m[1] * x + m[5] * y + m[13], m[2] * x + m[6] * y + m[14], m[3] * x + m[7] * y + m[15]];

  // Every drop's place for the camera given by matrix (the map's own, from its frame): on the screen (placed, for the
  // labels and taps) and its four corners on the map, ready to draw.
  function place(matrix) {
    const z = map.getZoom(), cv = map.getCanvas(), W = cv.clientWidth, H = cv.clientHeight;
    const world = 512 * 2 ** z, c = map.getCenter();
    const wMid = project(matrix, mercX(c.lng), mercY(c.lat))[3];
    const px = (PICTURE_PX / PICTURE_RATIO) * size(z) / 2;   // half the drop's side, page px at the middle's distance
    const shown = !off();
    placedNow = new Map();
    order = [];
    for (const f of features) {
      const p = f.properties, [lon, lat] = f.geometry.coordinates, mx = mercX(lon), my = mercY(lat);
      const a = project(matrix, mx, my);
      if (a[3] <= 0) continue;
      const x = (a[0] / a[3] + 1) / 2 * W, y = (1 - a[1] / a[3]) / 2 * H;
      placedNow.set(p.id, { x, y, f });
      if (!shown || hidden(p.id)) continue;
      const alpha = p.stale ? 0.4 : 1;
      // lying flat on the map, turned to its bearing (clockwise from north; the map's y runs south as the picture's down)
      const k = Math.min(4, Math.max(0, 0.5 + 0.5 * a[3] / wMid)) * px / world;
      const t = (p.bearing ?? 0) * R, cos = Math.cos(t) * k, sin = Math.sin(t) * k;
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => project(matrix, mx + u * cos - v * sin, my + u * sin + v * cos));
      order.push({ f, y, kind: KINDS.indexOf(kindOf(p)), alpha, corners });
    }
    order.sort((m, n) => m.y - n.y);   // (the lower on the screen over the higher, as the map's symbols)
    placeTails(matrix, W, H, z);
  }

  // The trails' corners for the camera given by matrix: on the screen, each side half the width out from the line (where
  // it bends, along the two pieces' mean, at most twice as far), back into the drawing's space.
  function placeTails(matrix, W, H, z) {
    tailData = null; tailIdx = null;
    if (!tails.length) return;
    tailHalf = tailWidth(z) / 2;
    const dpr = map.getCanvas().width / Math.max(1, W), out = tailHalf + 1 / dpr;
    const data = [], idx = [];
    const colourOf = new Map();
    // (a point closer than half a pixel to the last one kept is left out before any work: the trails follow the rails'
    // points, often every 50-200 m, dozens to a pixel far out; the line then strays less than half a pixel)
    const halfPxDeg = 0.5 * 360 / (512 * 2 ** z);
    for (const f of tails) {
      const cs = f.geometry?.coordinates;
      if (!cs || cs.length < 2) continue;
      const k = f.properties?.late ?? 'unknown';
      let rgb = colourOf.get(k);
      if (!rgb) { const n = parseInt(String(tailColour(k)).slice(1), 16); rgb = [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; colourOf.set(k, rgb); }
      // on the screen, with the distance along the line on the map (line-progress); repeats out
      const pts = [];
      let along = 0, px = null, py = null;
      let kLon = null, kLat = null;
      const kx = Math.cos(cs[cs.length - 1][1] * R);
      for (let j = 0; j < cs.length; j++) {
        const [lon, lat] = cs[j];
        if (kLon !== null && j < cs.length - 1 && Math.abs(lon - kLon) < halfPxDeg && Math.abs(lat - kLat) < halfPxDeg * kx) continue;   // (a degree north is 1/cos(lat) times the pixels of one east)
        kLon = lon; kLat = lat;
        const mx = mercX(lon), my = mercY(lat), a = project(matrix, mx, my);
        if (a[3] <= 0) { pts.length = 0; break; }
        if (px !== null) along += Math.hypot(mx - px, my - py);
        px = mx; py = my;
        const x = (a[0] / a[3] + 1) / 2 * W, y = (1 - a[1] / a[3]) / 2 * H;
        const q = pts.at(-1);
        if (q && Math.abs(q.x - x) < 0.01 && Math.abs(q.y - y) < 0.01) { q.along = along; continue; }
        pts.push({ x, y, z: a[2] / a[3], w: a[3], along });
      }
      if (pts.length < 2 || !(along > 0)) continue;
      const first = data.length / TAIL_FLOATS;
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i], a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
        const n0 = i > 0 ? normal(a, p) : normal(p, b), n1 = i < pts.length - 1 ? normal(p, b) : n0;
        let mx = n0[0] + n1[0], my = n0[1] + n1[1];
        const ml = Math.hypot(mx, my) || 1;
        mx /= ml; my /= ml;
        const k = out / Math.max(0.5, mx * n0[0] + my * n0[1]);
        const t = p.along / along;
        for (const s of [-1, 1]) {
          const x = p.x + mx * k * s, y = p.y + my * k * s;
          data.push((x / W * 2 - 1) * p.w, (1 - y / H * 2) * p.w, p.z * p.w, p.w, rgb[0], rgb[1], rgb[2], s * (1 + t));
        }
        if (i > 0) { const v = first + 2 * i; idx.push(v - 2, v - 1, v, v - 1, v + 1, v); }
      }
    }
    if (idx.length) { tailData = new Float32Array(data); tailIdx = new Uint32Array(idx); }
  }
  const normal = (a, b) => { const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1; return [-dy / l, dx / l]; };

  // The drops drawn into gl (the map's, in its frame, or the own canvas's), as placed.
  function drawInto(gl) {
    if (!order.length && !tailData) return;
    const r = resourcesOf(gl);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (tailData) {   // (the trails under the drops)
      const t = r.tail, dpr = map.getCanvas().width / Math.max(1, map.getCanvas().clientWidth);
      gl.useProgram(t.program);
      gl.bindVertexArray(t.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, t.data);
      gl.bufferData(gl.ARRAY_BUFFER, tailData, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, t.index);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, tailIdx, gl.DYNAMIC_DRAW);
      gl.uniform1f(t.half, tailHalf);
      gl.uniform1f(t.px, 1 / dpr);
      gl.drawElements(gl.TRIANGLES, tailIdx.length, gl.UNSIGNED_INT, 0);
      gl.bindVertexArray(null);
    }
    if (!order.length) { draws++; return; }
    if (r.pictures !== pictureVersion) sheetInto(gl, r);
    const n = order.length, data = new Float32Array(n * 4 * 7), sheetW = CELL * KINDS.length;
    let i = 0;
    for (const d of order) {
      const u0 = (d.kind * CELL + PAD) / sheetW, u1 = (d.kind * CELL + PAD + PICTURE_PX) / sheetW, v0 = PAD / CELL, v1 = (PAD + PICTURE_PX) / CELL;
      const uv = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
      for (let k = 0; k < 4; k++) {
        const q = d.corners[k];
        data[i++] = q[0]; data[i++] = q[1]; data[i++] = 0; data[i++] = q[3];
        data[i++] = uv[k][0]; data[i++] = uv[k][1]; data[i++] = d.alpha;
      }
    }
    gl.useProgram(r.program);
    gl.bindVertexArray(r.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, r.data);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, r.index);
    if (r.indexFor < n) {
      r.indexFor = Math.max(n, 2 * r.indexFor, 512);
      const idx = new Uint16Array(r.indexFor * 6);
      for (let q = 0; q < r.indexFor; q++) idx.set([q * 4, q * 4 + 1, q * 4 + 2, q * 4, q * 4 + 2, q * 4 + 3], q * 6);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, r.texture);
    gl.uniform1i(r.sampler, 0);
    gl.drawElements(gl.TRIANGLES, n * 6, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
    draws++;
  }

  // The own canvas: made the first time it may be used, let go after OWN_IDLE_MS where it may not.
  function ownCanvas() {
    if (own) return own.lost ? null : own;
    const canvas = document.createElement('canvas');
    canvas.className = 'dots-own';
    Object.assign(canvas.style, { position: 'absolute', left: '0', top: '0', pointerEvents: 'none', display: 'none' });
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
    if (!gl) { own = { lost: true }; return null; }   // (no second drawing context here: the drops stay in the map)
    own = { canvas, gl, lost: false, dirty: false, idle: 0 };
    const o = own;
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); o.lost = true; onLost?.(); });
    canvas.addEventListener('webglcontextrestored', () => { res.delete(o.gl); o.lost = false; o.dirty = true; onLost?.(); });
    map.getCanvas().after(canvas);
    return own;
  }
  function releaseOwn() {
    if (!own?.gl) { own = null; return; }
    clearTimeout(own.idle);
    own.gl.getExtension('WEBGL_lose_context')?.loseContext();
    own.canvas.remove();
    own = null;
  }
  function drawOwn(o) {
    const mc = map.getCanvas(), c = o.canvas;
    if (c.width !== mc.width || c.height !== mc.height) { c.width = mc.width; c.height = mc.height; }
    if (c.style.width !== mc.style.width || c.style.height !== mc.style.height) Object.assign(c.style, { width: mc.style.width, height: mc.style.height });
    const gl = o.gl;
    gl.viewport(0, 0, c.width, c.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!order.length && !tailData) { if (o.dirty) { o.dirty = false; c.style.display = 'none'; } return; }
    drawInto(gl);
    o.dirty = true;
    if (c.style.display) c.style.display = '';
  }
  function clearOwn() {
    if (!own?.gl || own.lost || !own.dirty) return;
    own.gl.clearColor(0, 0, 0, 0);
    own.gl.clear(own.gl.COLOR_BUFFER_BIT);
    own.dirty = false;
    own.canvas.style.display = 'none';
  }
  function cameraKey() {
    const c = map.getCenter(), cv = map.getCanvas();
    return `${c.lng},${c.lat},${map.getZoom()},${map.getBearing()},${map.getPitch()},${cv.width},${cv.height}`;
  }
  let mapGl = null;           // the map's drawing context (its things made again after it was lost)
  const lostMap = () => { if (mapGl) res.delete(mapGl); };

  return {
    id: 'train-dots',
    type: 'custom',
    renderingMode: '2d',
    onAdd(m) {
      map = m;
      m.getCanvas().addEventListener('webglcontextrestored', lostMap);
    },
    onRemove() {
      map?.getCanvas().removeEventListener('webglcontextrestored', lostMap);
      clearOwn();
      last = null;
    },
    render(gl, args) {
      mapGl = gl;
      const key = cameraKey(), still = last?.key === key, may = !off() && light();
      if (own?.gl) {
        if (may) { clearTimeout(own.idle); own.idle = 0; } else if (!own.idle) own.idle = setTimeout(releaseOwn, OWN_IDLE_MS);
      }
      const o = still && may ? ownCanvas() : null;
      last = { matrix: Array.from(args.defaultProjectionData.mainMatrix), key, own: Boolean(o) };
      place(last.matrix);
      if (o) { drawOwn(o); return; }
      clearOwn();
      drawInto(gl);
    },
    set(f) { features = f; },
    setTails(lines) { tails = lines ?? []; },
    features: () => features,
    // The drops moved, the camera not: drawn on their own canvas alone (the map's last frame put them there).
    drawAlone() {
      if (!map || !last?.own || off() || !light() || cameraKey() !== last.key) return false;
      const o = ownCanvas();
      if (!o) return false;
      place(last.matrix);
      drawOwn(o);
      return true;
    },
    dotsIn(box) {
      const cv = map?.getCanvas();
      if (!cv) return [];
      const [[x0, y0], [x1, y1]] = box ?? [[0, 0], [cv.clientWidth, cv.clientHeight]], r = tapRadius(map.getZoom());
      const hits = [];
      for (const [, q] of placedNow) {
        const dx = Math.max(x0 - q.x, 0, q.x - x1), dy = Math.max(y0 - q.y, 0, q.y - y1);
        if (dx * dx + dy * dy <= r * r) hits.push(q);
      }
      return hits.sort((a, b) => b.y - a.y).map(q => q.f);   // (topmost first)
    },
    placed: () => placedNow,
    setPictures() { pictureVersion++; },
    drawCount: () => draws,
    onOwn: () => Boolean(own?.dirty),
    // The map's style is about to be swapped (light/dark): its layers go without onRemove.
    release() { clearOwn(); last = null; },
  };
}
