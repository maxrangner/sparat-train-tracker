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
const W_CUT = 0.02;                         // the lines cut where their distance is this share of the middle's (behind the camera)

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
uniform float u_flat;
void main() { gl_Position = a_pos; v_rgb = a_colour.rgb; v_along = u_flat > 0.5 ? 1.0 : abs(a_colour.a) - 1.0; v_side = u_flat > 0.5 ? a_colour.a : sign(a_colour.a); }`;
const TAIL_FRAGMENT = `#version 300 es
precision mediump float;
uniform float u_half; uniform float u_px; uniform float u_opacity;
in vec3 v_rgb; in float v_along; in float v_side;
out vec4 color;
void main() {
  float a = v_along < 0.5 ? v_along * 0.9 : 0.45 + (v_along - 0.5) * 1.1;
  float edge = clamp((u_half - abs(v_side) * (u_half + u_px)) / u_px + 0.5, 0.0, 1.0);
  color = vec4(v_rgb, 1.0) * a * edge * u_opacity;
}`;
const TAIL_FLOATS = 8;

const mercX = lon => (lon + 180) / 360;
const mercY = lat => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;
const R = Math.PI / 180;

export function createDotLayer({ pictures, hidden = () => false, off = () => false, light = () => false, onLost = null, size = () => 1,
  tailColour = () => '#888888', tailWidth = () => 3, trailLook = () => ({ edge: '#ffffff', edgeOpacity: 0.55, edgeWidth: 8, colour: '#3399ff', width: 4.5 }) }) {
  let map = null;
  let features = [];
  let tails = [];             // Rewind's trails (setTails)
  let trail = null;           // Rewind's picked train's line (setTrail): [[[lon, lat], ...], ...]
  // its two strips (the soft edge, the line), each { buf, len, idx, idxLen, half }, as last placed
  const strips = [{ buf: new Float32Array(TAIL_FLOATS * 1024), len: 0, idx: new Uint32Array(6 * 1024), idxLen: 0, half: 4 },
    { buf: new Float32Array(TAIL_FLOATS * 1024), len: 0, idx: new Uint32Array(6 * 1024), idxLen: 0, half: 2.25 }];
  let tailHalf = 1.5;         // their half width as last placed
  let pictureVersion = 0;
  let last = null;            // the map's last frame: { matrix, key, own }
  let draws = 0;
  let placedNow = new Map();  // id -> { x, y, f }
  let placedFrom = null;      // the trains placedNow was worked out for
  // (asked for between drawings, placedNow brought up to date first: close in, with the camera still, the map is hardly
  // drawn, and the drops' places for taps, the hover and the labels went stale; found 2026-12-02 by a film)
  function fresh() {
    if (!map || (placedFrom === features && last?.key === cameraKey())) return;
    if (last && last.key === cameraKey()) { place(last.matrix); return; }
    placedNow = new Map();   // (the camera moved since the map last drew: from its own projection)
    for (const f of features) { const q = map.project(f.geometry.coordinates); placedNow.set(f.properties.id, { x: q.x, y: q.y, f }); }
    placedFrom = null;
  }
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
      half: gl.getUniformLocation(tp, 'u_half'), px: gl.getUniformLocation(tp, 'u_px'), flat: gl.getUniformLocation(tp, 'u_flat'), opacity: gl.getUniformLocation(tp, 'u_opacity'),
      vao: gl.createVertexArray(), data: gl.createBuffer(), index: gl.createBuffer() };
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

  // (number buffers kept and grown, not made anew per drop or point in every drawing: 2026-12-02)
  let corners = new Float64Array(16 * 512);   // each drop's four corners in the drawing's space (x, y, z, w)
  let dropData = new Float32Array(28 * 512);  // what the drops' drawing is handed
  let tailBuf = new Float32Array(TAIL_FLOATS * 4096), tailLen = 0;
  let idxBuf = new Uint32Array(6 * 4096), idxLen = 0;
  let pt = new Float64Array(6 * 1024);        // a trail's points on the screen: x, y, z, w, along (one trail at a time)
  const grow = (buf, need) => { if (buf.length >= need) return buf; const n = new buf.constructor(Math.max(need, buf.length * 2)); n.set(buf); return n; };
  const UV = [];   // each picture's four corners in the sheet
  for (let kind = 0; kind < KINDS.length; kind++) {
    const sheetW = CELL * KINDS.length, u0 = (kind * CELL + PAD) / sheetW, u1 = (kind * CELL + PAD + PICTURE_PX) / sheetW, v0 = PAD / CELL, v1 = (PAD + PICTURE_PX) / CELL;
    UV.push([u0, v0, u1, v0, u1, v1, u0, v1]);
  }
  const CORNER_U = [-1, 1, 1, -1], CORNER_V = [-1, -1, 1, 1];

  // Every drop's place for the camera given by matrix (the map's own, from its frame): on the screen (placed, for the
  // labels and taps) and its four corners on the map, ready to draw.
  function place(matrix) {
    const z = map.getZoom(), cv = map.getCanvas(), W = cv.clientWidth, H = cv.clientHeight;
    const world = 512 * 2 ** z, c = map.getCenter(), m = matrix;
    const wMid = project(matrix, mercX(c.lng), mercY(c.lat))[3];
    const px = (PICTURE_PX / PICTURE_RATIO) * size(z) / 2;   // half the drop's side, page px at the middle's distance
    const shown = !off();
    placedNow = new Map();
    placedFrom = features;
    order = [];
    corners = grow(corners, features.length * 16);
    for (const f of features) {
      const p = f.properties, [lon, lat] = f.geometry.coordinates, mx = mercX(lon), my = mercY(lat);
      const aw = m[3] * mx + m[7] * my + m[15];
      if (aw <= 0) continue;
      const x = ((m[0] * mx + m[4] * my + m[12]) / aw + 1) / 2 * W, y = (1 - (m[1] * mx + m[5] * my + m[13]) / aw) / 2 * H;
      placedNow.set(p.id, { x, y, f });
      if (!shown || hidden(p.id)) continue;
      // lying flat on the map, turned to its bearing (clockwise from north; the map's y runs south as the picture's down)
      const k = Math.min(4, Math.max(0, 0.5 + 0.5 * aw / wMid)) * px / world;
      const t = (p.bearing ?? 0) * R, cos = Math.cos(t) * k, sin = Math.sin(t) * k, at = order.length * 16;
      for (let q = 0; q < 4; q++) {
        const u = CORNER_U[q], v = CORNER_V[q], cx = mx + u * cos - v * sin, cy = my + u * sin + v * cos, o = at + q * 4;
        corners[o] = m[0] * cx + m[4] * cy + m[12]; corners[o + 1] = m[1] * cx + m[5] * cy + m[13];
        corners[o + 2] = m[2] * cx + m[6] * cy + m[14]; corners[o + 3] = m[3] * cx + m[7] * cy + m[15];
      }
      order.push({ f, y, kind: KINDS.indexOf(kindOf(p)), alpha: p.stale ? 0.4 : 1, at });
    }
    order.sort((a, b) => a.y - b.y);   // (the lower on the screen over the higher, as the map's symbols)
    // (the lines cut where they pass behind the camera, the part in front kept, as the map's line layers had it: tilted
    // close in, the start of a long trip lies behind the camera, and the whole line was left out but its last piece;
    // Max's phone, 2026-12-02, train 540 from Malmö; docs/perf-1201/trail-probe.mjs)
    const wMin = wMid * W_CUT;
    placeTails(matrix, W, H, z, wMin);
    placeTrail(matrix, W, H, wMin);
  }
  // A line's points on the screen into pt from `from` on (x, y, z, w; along: put at the caller's), cut where it passes
  // behind the camera: each point at(j) -> [mx, my]; run(start, end) for each piece in front (pt's points start..end-1).
  // skip(j) -> true leaves a point out (the trails' thinning; never the first or the last).
  // keep: the pieces stay in pt one after another, for a caller that reads them after the whole line is done (the
  // trails: placeTails needs the line's whole length first). Without it every piece is written from pt's start, over the
  // one before: a trail that passed behind the camera and came back was then drawn from its second piece's points, twice
  // (the review before version 1, r3-7).
  function cutInto(count, at, wMin, m, W, H, run, skip = null, along = null, keep = false) {
    let n = 0, start = 0, pmx = 0, pmy = 0, pw = null;
    const put = (mx, my, w, a) => {
      const x = ((m[0] * mx + m[4] * my + m[12]) / w + 1) / 2 * W, y = (1 - (m[1] * mx + m[5] * my + m[13]) / w) / 2 * H;
      if (n > start && Math.abs(pt[(n - 1) * 5] - x) < 0.01 && Math.abs(pt[(n - 1) * 5 + 1] - y) < 0.01) { pt[(n - 1) * 5 + 4] = a; return; }
      pt = grow(pt, (n + 1) * 5);
      const o = n * 5; pt[o] = x; pt[o + 1] = y; pt[o + 2] = (m[2] * mx + m[6] * my + m[14]) / w; pt[o + 3] = w; pt[o + 4] = a; n++;
    };
    const end = () => { if (n - start >= 2) { run(start, n); if (keep) { start = n; return; } } n = start; };
    let a = 0;
    for (let j = 0; j < count; j++) {
      if (skip && j > 0 && j < count - 1 && skip(j)) continue;
      const [mx, my] = at(j), w = m[3] * mx + m[7] * my + m[15];
      const da = pw === null ? 0 : Math.hypot(mx - pmx, my - pmy);
      if (pw !== null && (w >= wMin) !== (pw >= wMin)) {   // (where it crosses: w runs straight along the piece)
        const t = (wMin - pw) / (w - pw);
        put(pmx + (mx - pmx) * t, pmy + (my - pmy) * t, wMin, a + da * t);
        if (w < wMin) end();
      }
      a += da;
      if (w >= wMin) put(mx, my, w, a);
      pmx = mx; pmy = my; pw = w;
    }
    end();
    if (along) along.total = a;
  }

  // Rewind's picked train's line (as the map's two line layers had it: a soft edge 8 px at 0.55 under the line 4.5 px in
  // the accent, round ends; its bends mitred, not rounded: Max, 2026-12-02, "3": "a hair different" accepted), on the
  // screen: two strips, the same corners as the trails' (placeTails), and a half circle at each end.
  const rgbOf = (hex) => { const n = parseInt(String(hex).slice(1), 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
  function placeTrail(matrix, W, H, wMin) {
    for (const st of strips) { st.len = 0; st.idxLen = 0; }
    if (!trail?.length) return;
    const m = matrix, look = trailLook(), dpr = map.getCanvas().width / Math.max(1, W);
    strips[0].half = look.edgeWidth / 2; strips[0].rgb = rgbOf(look.edge); strips[0].opacity = look.edgeOpacity;
    strips[1].half = look.width / 2; strips[1].rgb = rgbOf(look.colour); strips[1].opacity = 1;
    for (const line of trail) {
      if (!line || line.length < 2) continue;
      cutInto(line.length, j => [mercX(line[j][0]), mercY(line[j][1])], wMin, m, W, H,
        (s, e) => { for (const st of strips) stripInto(st, s, e, W, H, st.half + 1 / dpr); });
    }
  }
  // One strip of pt's points s..e-1 into st: two corners a point, mitred (at most twice out), and a half circle at each end
  // (side 0 at its middle, 1 at its rim: the edge smoothed the same).
  function stripInto(st, s, e, W, H, out) {
    const CAP = 8, n = e - s;
    st.buf = grow(st.buf, st.len + (n * 2 + 2 * (CAP + 2)) * TAIL_FLOATS);
    st.idx = grow(st.idx, st.idxLen + n * 6 + 2 * CAP * 3);
    const push = (x, y, i, side) => {
      const w = pt[i * 5 + 3], b = st.buf;
      b[st.len++] = (x / W * 2 - 1) * w; b[st.len++] = (1 - y / H * 2) * w; b[st.len++] = pt[i * 5 + 2] * w; b[st.len++] = w;
      b[st.len++] = st.rgb[0]; b[st.len++] = st.rgb[1]; b[st.len++] = st.rgb[2]; b[st.len++] = side;
      return st.len / TAIL_FLOATS - 1;
    };
    let n0x = 0, n0y = 0, nLx = 0, nLy = 0;
    for (let i = s; i < e; i++) {
      const o = i * 5, x0 = pt[o], y0 = pt[o + 1];
      const ia = i > s ? i - 1 : i, ib = i < e - 1 ? i + 1 : i;
      let ax = x0 - pt[ia * 5], ay = y0 - pt[ia * 5 + 1], bx = pt[ib * 5] - x0, by = pt[ib * 5 + 1] - y0;
      if (i === s) { ax = bx; ay = by; } else if (i === e - 1) { bx = ax; by = ay; }
      const la = Math.hypot(ax, ay) || 1, lb = Math.hypot(bx, by) || 1;
      const pax = -ay / la, pay = ax / la, pbx = -by / lb, pby = bx / lb;
      let mx = pax + pbx, my = pay + pby;
      const ml = Math.hypot(mx, my) || 1;
      mx /= ml; my /= ml;
      const k = out / Math.max(0.5, mx * pax + my * pay);
      const v = push(x0 - mx * k, y0 - my * k, i, -1);
      push(x0 + mx * k, y0 + my * k, i, 1);
      if (i === s) { n0x = pax; n0y = pay; }
      if (i === e - 1) { nLx = pax; nLy = pay; }
      if (i > s) { const I = st.idx; I[st.idxLen++] = v - 2; I[st.idxLen++] = v - 1; I[st.idxLen++] = v; I[st.idxLen++] = v - 1; I[st.idxLen++] = v + 1; I[st.idxLen++] = v; }
    }
    // the round ends: from one side round the outside to the other
    for (const [i, nx, ny, dir] of [[s, n0x, n0y, 1], [e - 1, nLx, nLy, -1]]) {   // (the start's round backwards, the end's forwards)
      const x0 = pt[i * 5], y0 = pt[i * 5 + 1], c = push(x0, y0, i, 0);
      const fx = -ny * dir, fy = nx * dir;   // (outwards along the line)
      let prev = -1;
      for (let s = 0; s <= CAP; s++) {
        const a = Math.PI * s / CAP, ux = nx * Math.cos(a) + fx * Math.sin(a), uy = ny * Math.cos(a) + fy * Math.sin(a);
        const v = push(x0 + ux * out, y0 + uy * out, i, 1);
        if (prev >= 0) { const I = st.idx; I[st.idxLen++] = c; I[st.idxLen++] = prev; I[st.idxLen++] = v; }
        prev = v;
      }
    }
  }

  // The trails' corners for the camera given by matrix: on the screen, each side half the width out from the line (where
  // it bends, along the two pieces' mean, at most twice as far), back into the drawing's space.
  function placeTails(matrix, W, H, z, wMin) {
    tailLen = 0; idxLen = 0;
    if (!tails.length) return;
    const m = matrix;
    tailHalf = tailWidth(z) / 2;
    const dpr = map.getCanvas().width / Math.max(1, W), out = tailHalf + 1 / dpr;
    const colourOf = new Map();
    // (a point closer than half a pixel to the last one kept is left out before any work: the trails follow the rails'
    // points, often every 50-200 m, dozens to a pixel far out; the line then strays less than half a pixel)
    const halfPxDeg = 0.5 * 360 / (512 * 2 ** z);
    for (const f of tails) {
      const cs = f.geometry?.coordinates;
      if (!cs || cs.length < 2) continue;
      const rgbOf = (kind) => {
        let c = colourOf.get(kind);
        if (!c) { const n = parseInt(String(tailColour(kind)).slice(1), 16); c = [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; colourOf.set(kind, c); }
        return c;
      };
      // (a colour a place: properties.lates, the lateness the train had there (src/frame.js; Max, 2026-12-05: a trail
      // keeps the colours it was laid in); the colour starts where its first place is along the line, the same measure
      // as cutInto's 'along': [distance, rgb, ...]. Without lates: the one colour, properties.late.)
      const lates = f.properties?.lates;
      let rgb = rgbOf(f.properties?.late ?? 'unknown');
      if (Array.isArray(lates) && lates.length === cs.length) {
        const breaks = [];
        let acc = 0, px = mercX(cs[0][0]), py = mercY(cs[0][1]), prev = null;
        for (let j = 0; j < cs.length; j++) {
          const x = mercX(cs[j][0]), y = mercY(cs[j][1]);
          acc += Math.hypot(x - px, y - py); px = x; py = y;
          const k = lates[j] ?? 'unknown';
          if (k !== prev) { breaks.push(acc, rgbOf(k)); prev = k; }
        }
        if (breaks.length > 2) rgb = (a) => { let c = breaks[1]; for (let b = 2; b < breaks.length && breaks[b] <= a; b += 2) c = breaks[b + 1]; return c; };
        else rgb = breaks[1];
      }
      // on the screen, with the distance along the line on the map (line-progress, of the whole line: the pieces in front
      // of the camera keep their shade); repeats out
      let kLon = cs[0][0], kLat = cs[0][1];
      const kx = Math.cos(cs[cs.length - 1][1] * R), runs = [], along = { total: 0 };
      // (a degree north is 1/cos(lat) times the pixels of one east)
      const thin = (j) => { const lon = cs[j][0], lat = cs[j][1];
        if (Math.abs(lon - kLon) < halfPxDeg && Math.abs(lat - kLat) < halfPxDeg * kx) return true;
        kLon = lon; kLat = lat; return false; };
      cutInto(cs.length, j => [mercX(cs[j][0]), mercY(cs[j][1])], wMin, m, W, H, (s, e) => runs.push(s, e), thin, along, true);
      if (!runs.length || !(along.total > 0)) continue;
      for (let r = 0; r < runs.length; r += 2) tailInto(runs[r], runs[r + 1], along.total, rgb, out, W, H);
    }
  }
  // One trail's piece in front of the camera, pt's points s..e-1, into the trails' strips (W, H: the screen's size).
  function tailInto(s, e, along, rgb, out, W, H) {
    {
      const n = e - s;
      tailBuf = grow(tailBuf, tailLen + n * 2 * TAIL_FLOATS);
      idxBuf = grow(idxBuf, idxLen + n * 6);
      const first = tailLen / TAIL_FLOATS - 2 * s;
      for (let i = s; i < e; i++) {
        const o = i * 5, x0 = pt[o], y0 = pt[o + 1];
        // the pieces' normals before and after the point (the ends: their one piece's)
        const ia = i > s ? i - 1 : i, ib = i < e - 1 ? i + 1 : i;
        let ax = x0 - pt[ia * 5], ay = y0 - pt[ia * 5 + 1], bx = pt[ib * 5] - x0, by = pt[ib * 5 + 1] - y0;
        if (i === s) { ax = bx; ay = by; } else if (i === e - 1) { bx = ax; by = ay; }
        const la = Math.hypot(ax, ay) || 1, lb = Math.hypot(bx, by) || 1;
        const n0x = -ay / la, n0y = ax / la, n1x = -by / lb, n1y = bx / lb;
        let mx = n0x + n1x, my = n0y + n1y;
        const ml = Math.hypot(mx, my) || 1;
        mx /= ml; my /= ml;
        const k = out / Math.max(0.5, mx * n0x + my * n0y), t = pt[o + 4] / along, w = pt[o + 3], zz = pt[o + 2] * w;
        const c = typeof rgb === 'function' ? rgb(pt[o + 4]) : rgb;
        for (let s = -1; s <= 1; s += 2) {
          const x = x0 + mx * k * s, y = y0 + my * k * s;
          tailBuf[tailLen++] = (x / W * 2 - 1) * w; tailBuf[tailLen++] = (1 - y / H * 2) * w; tailBuf[tailLen++] = zz; tailBuf[tailLen++] = w;
          tailBuf[tailLen++] = c[0]; tailBuf[tailLen++] = c[1]; tailBuf[tailLen++] = c[2]; tailBuf[tailLen++] = s * (1 + t);
        }
        if (i > s) { const v = first + 2 * i; idxBuf[idxLen++] = v - 2; idxBuf[idxLen++] = v - 1; idxBuf[idxLen++] = v; idxBuf[idxLen++] = v - 1; idxBuf[idxLen++] = v + 1; idxBuf[idxLen++] = v; }
      }
    }
  }

  // The drops drawn into gl (the map's, in its frame, or the own canvas's), as placed.
  function drawInto(gl) {
    if (!order.length && !idxLen && !strips[1].idxLen) return;
    const r = resourcesOf(gl);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (idxLen) {   // (the trails under the drops)
      const t = r.tail, dpr = map.getCanvas().width / Math.max(1, map.getCanvas().clientWidth);
      gl.useProgram(t.program);
      gl.bindVertexArray(t.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, t.data);
      gl.bufferData(gl.ARRAY_BUFFER, tailBuf.subarray(0, tailLen), gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, t.index);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idxBuf.subarray(0, idxLen), gl.DYNAMIC_DRAW);
      gl.uniform1f(t.half, tailHalf);
      gl.uniform1f(t.px, 1 / dpr);
      gl.uniform1f(t.flat, 0);
      gl.uniform1f(t.opacity, 1);
      gl.drawElements(gl.TRIANGLES, idxLen, gl.UNSIGNED_INT, 0);
      gl.bindVertexArray(null);
    }
    for (const st of strips) {   // (the picked train's line over the trails, under the drops, as the map's layers lay)
      if (!st.idxLen) continue;
      const t = r.tail, dpr = map.getCanvas().width / Math.max(1, map.getCanvas().clientWidth);
      gl.useProgram(t.program);
      gl.bindVertexArray(t.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, t.data);
      gl.bufferData(gl.ARRAY_BUFFER, st.buf.subarray(0, st.len), gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, t.index);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, st.idx.subarray(0, st.idxLen), gl.DYNAMIC_DRAW);
      gl.uniform1f(t.half, st.half);
      gl.uniform1f(t.px, 1 / dpr);
      gl.uniform1f(t.flat, 1);
      gl.uniform1f(t.opacity, st.opacity);
      gl.drawElements(gl.TRIANGLES, st.idxLen, gl.UNSIGNED_INT, 0);
      gl.bindVertexArray(null);
    }
    if (!order.length) { draws++; return; }
    if (r.pictures !== pictureVersion) sheetInto(gl, r);
    const n = order.length;
    dropData = grow(dropData, n * 28);
    let i = 0;
    for (const d of order) {
      const uv = UV[d.kind];
      for (let k = 0; k < 4; k++) {
        const o = d.at + k * 4;
        dropData[i++] = corners[o]; dropData[i++] = corners[o + 1]; dropData[i++] = 0; dropData[i++] = corners[o + 3];
        dropData[i++] = uv[k * 2]; dropData[i++] = uv[k * 2 + 1]; dropData[i++] = d.alpha;
      }
    }
    gl.useProgram(r.program);
    gl.bindVertexArray(r.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, r.data);
    gl.bufferData(gl.ARRAY_BUFFER, dropData.subarray(0, n * 28), gl.DYNAMIC_DRAW);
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
    if (!order.length && !idxLen && !strips[1].idxLen) { if (o.dirty) { o.dirty = false; c.style.display = 'none'; } return; }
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
    setTrail(lines) { trail = lines?.length ? lines : null; },
    tails: () => tails,
    trail: () => trail,
    hasTails: () => tails.length > 0,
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
      fresh();
      const [[x0, y0], [x1, y1]] = box ?? [[0, 0], [cv.clientWidth, cv.clientHeight]], r = tapRadius(map.getZoom());
      const hits = [];
      for (const [, q] of placedNow) {
        const dx = Math.max(x0 - q.x, 0, q.x - x1), dy = Math.max(y0 - q.y, 0, q.y - y1);
        if (dx * dx + dy * dy <= r * r) hits.push(q);
      }
      return hits.sort((a, b) => b.y - a.y).map(q => q.f);   // (topmost first)
    },
    placed: () => { fresh(); return placedNow; },
    setPictures() { pictureVersion++; },
    drawCount: () => draws,
    onOwn: () => Boolean(own?.dirty),
    // The map's style is about to be swapped (light/dark): its layers go without onRemove.
    release() { clearOwn(); last = null; },
  };
}
