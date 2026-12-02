// The 3D trains, drawn into the map with three.js (a MapLibre "custom layer").
// Shown from modelZoom() in; further out the dots carry the map (groups and icons come in step 5).
import * as THREE from 'three';
import { MercatorCoordinate } from 'maplibre-gl';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildTrain } from './train-model.js';
import { styleFor } from './brands.js';
import { buildToy } from './toy-trains.js';
import { toyFor } from './toy-brands.js';
import { settings } from './settings.js';
import { modelScale } from './model-size.js';
import { isToy, modelsAt } from './model-zoom.js';

// From which zoom the models show: src/model-zoom.js (kept apart so the map needn't load this file to know).
export { isToy, symbolOnly, modelZoom, modelsAt } from './model-zoom.js';
const EARTH = 40075016.686;   // metres round the equator

// Kept for as long as the page lives, shared by every layer made (a settings change makes a new layer, map.js):
// one three.js renderer per map canvas, and each model built once per look. A new renderer and new models per
// layer were never given back: 50 settings changes left 13,736 graphics buffers where there had been 786
// (measured 2026-11-13).
const renderers = new WeakMap();   // the map's WebGL context -> its three.js renderer
// The trains' own see-through canvas, laid right over the map's (under the page's labels and names), with a renderer
// of its own: one per map canvas, made the first time it is used (Max's weaker phone, 2026-12-01). Where the map draws
// nothing over the trains (src/map.js says when: light()), the models are drawn there instead of into the map, so a
// train that moves while the camera keeps still costs a drawing of the trains alone (drawAlone), not of the whole map:
// close in, still, the map was drawn 38-40 times a second for that (test browser: the software drawing 850-1030 % of a
// core; 110-120 % with the map left alone). Whenever the map draws, the trains are drawn there in that same frame (as
// deck.gl's own canvas over a map does), so the two never show different moments.
const owns = new WeakMap();        // the map's canvas -> { canvas, renderer, lost, dirty }
function ownCanvas(mapCanvas, antialias) {
  let own = owns.get(mapCanvas);
  if (own) return own.lost ? null : own;
  const canvas = document.createElement('canvas');
  canvas.className = 'trains-own';
  // (hidden while it holds nothing, so the page has no see-through layer to lay over the map then)
  Object.assign(canvas.style, { position: 'absolute', left: '0', top: '0', pointerEvents: 'none', display: 'none' });
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, premultipliedAlpha: true, antialias });
  } catch {
    owns.set(mapCanvas, { lost: true });   // no second drawing context on this device: the trains stay in the map
    return null;
  }
  renderer.setClearColor(0x000000, 0);
  own = { canvas, renderer, lost: false, dirty: false };
  canvas.addEventListener('webglcontextlost', () => { own.lost = true; own.onLost?.(); });
  canvas.addEventListener('webglcontextrestored', () => { own.lost = false; own.dirty = true; own.onLost?.(); });
  mapCanvas.after(canvas);
  owns.set(mapCanvas, own);
  return own;
}
// The trains' own canvas let go (its graphics memory: a full-screen picture and a copy of every model, about 20 MB on
// a 1080 × 2400 phone): after OWN_IDLE_MS where it can't be used (far out, the dots' zooms, Symbol); made again when it
// can (the code review of 2026-12-01).
const OWN_IDLE_MS = 30000;
function releaseOwn(mapCanvas) {
  const own = owns.get(mapCanvas);
  owns.delete(mapCanvas);
  if (!own?.renderer) return;
  clearTimeout(own.idle);
  own.onLost = null;
  own.renderer.dispose();
  own.renderer.forceContextLoss();
  own.canvas.remove();
}
const built = new Map();           // 'toy|<key>' or 'real|<key>' -> a built train to clone
const faded = new Map();           // a model's paint -> its see-through copy, for grey trains

// Join each car's parts that share a paint into one part. A model is built from many small shapes (a realistic
// SL Pendeltåg: 97, an SJ night train: 127), and every one was drawn by itself, every frame, for every train on
// screen. The triangles and paints stay exactly the same, so the picture does too; the builders (train-model.js,
// toy-trains.js) and tools/models-check.mjs, which looks at the parts one by one, are not touched.
function joinParts(train) {
  train.updateMatrixWorld(true);
  for (const car of train.children) {
    if (car.isMesh) continue;   // one part already (the piece between two cars)
    const parts = [];
    let odd = false;            // anything that isn't a plain part or a group of parts: leave the car as built
    car.traverse((o) => { if (o.isMesh) parts.push(o); else if (o !== car && !o.isGroup) odd = true; });
    if (odd || parts.length < 2) continue;
    const toCar = car.matrixWorld.clone().invert(), byPaint = new Map();
    for (const p of parts) {
      const place = new THREE.Matrix4().multiplyMatrices(toCar, p.matrixWorld);
      if (place.determinant() < 0) { odd = true; break; }   // a mirrored part would turn inside out
      const g = p.geometry.index ? p.geometry.toNonIndexed() : p.geometry.clone();
      for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'color') g.deleteAttribute(name);   // colour: the faceted trains paint by corner
      g.applyMatrix4(place);
      (byPaint.get(p.material) ?? byPaint.set(p.material, []).get(p.material)).push(g);
    }
    if (odd) continue;
    const joined = [];
    for (const [paint, shapes] of byPaint) {
      const g = shapes.length > 1 ? mergeGeometries(shapes) : shapes[0];
      if (!g) { odd = true; break; }
      joined.push(new THREE.Mesh(g, paint));
    }
    if (odd) continue;
    car.clear();
    car.add(...joined);
  }
}

// getTrains() -> [{ id, lon, lat, bearing (compass degrees), brand, stale }] at the moment being drawn.
// selection() -> { id, colour, faded } for the selected train, or null: a ring on the ground round its model, under it
// (Max, 2026-11-15: "the ring around the train should be underneath the model, not on top"), as wide as the model is
// long as drawn, plus RING_MARGIN_PX; RING_PX thick, as the ring further out.
// along(id, d) -> { lon, lat } d metres along the train's track from its drawn place (+ ahead), or null: each car
// is set on the track there, so a train bends round a curve (without it, or where it gives null, the train is
// drawn straight).
const RING_MARGIN_PX = 8, RING_PX = 2.5;
// At most this many car shadows at once (far more cars than a screen shows close in).
const SHADOW_MAX = 1500;
// A soft dark patch, darkest in the middle, gone at its edge (drawn once, shared by every layer).
let shadowTexture = null;
const shadowPaint = () => {
  if (!shadowTexture) {
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const g = cv.getContext('2d'), gr = g.createRadialGradient(32, 32, 4, 32, 32, 32);
    gr.addColorStop(0, 'rgba(0,0,0,0.5)'); gr.addColorStop(0.6, 'rgba(0,0,0,0.22)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    shadowTexture = new THREE.CanvasTexture(cv);
  }
  return new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false });
};
// light() -> true where the trains may be drawn on their own canvas (src/map.js: nothing of the map over them); onLost():
// that canvas was lost or came back (the map draws again).
export function createTrainLayer({ getTrains, along = null, selection = null, light = () => false, onLost = null }) {
  let map, renderer, scene, camera;
  let antialias = false;   // as the map's own drawing (its context's), so the trains' edges look the same on their canvas
  let last = null;         // the map's last frame: { matrix, key } (the camera it was drawn with), for drawAlone
  let draws = 0;           // how many times the trains were drawn (the frame meter, src/meter.js)
  // The selected train's ring: a flat ring of radius 1 on the ground, scaled to the model. Its thickness is a share of
  // the radius, so a new shape is made only when that share changes by half a percent.
  let ring = null, ringShare = null;
  let shadows = null;
  const ringPaint = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, side: THREE.DoubleSide });
  const TOY = isToy();   // fixed for this layer
  const shown = new Map();        // id -> { object, brand }
  // Each drawn train's outline on the ground: id -> { lon, lat, bearing, length, width } in metres, the middle at
  // lon/lat (map.js: a tap anywhere on the model opens the train); cars: where each car lies when the train is bent
  // along its track (bend below), else null.
  const outlines = new Map();
  // brand -> a built train to clone (clones share shapes and paint); kept in `built` for the layers after this one
  const templates = { has: key => built.has(`${TOY ? 'toy' : 'real'}|${key}`), get: key => built.get(`${TOY ? 'toy' : 'real'}|${key}`),
    set: (key, train) => built.set(`${TOY ? 'toy' : 'real'}|${key}`, train) };

  // A stale train (silent for a while, or no data at all) is drawn plain grey and see-through, in its own shape
  // (Max, 2026-11-13; it used to turn into the plain three-car model, so an eight-car train shrank when it went
  // grey): its company's model in the plain model's colours, with its own copies of the materials, so the shared
  // ones in train-model.js stay as they are.
  const STALE = '\0stale';
  // On the night side of the sun's line (src/sun.js; Settings → Day and night) a train's windows are lit: its own model
  // built once more with the windows in their own unlit, warm paint (train-kit.js lit). t.night comes from src/main.js.
  const NIGHT = '\0night';
  // (ghost: Rewind's picked train that the filter hides, drawn in the same grey, see-through look; src/frame.js)
  const keyOf = t => (t.stale || t.ghost ? STALE : '') + (t.night && !t.stale && !t.ghost ? NIGHT : '') + (t.brand ?? '');
  const templateFor = (key) => {
    if (!templates.has(key)) {
      const stale = key.startsWith(STALE), rest = stale ? key.slice(STALE.length) : key;
      const lit = rest.startsWith(NIGHT), brand = (lit ? rest.slice(NIGHT.length) : rest) || null;
      const style = TOY ? toyFor(brand) : styleFor(brand);
      const plain = TOY ? toyFor(null) : styleFor(null);
      // Realistic trains: the company's own train model (toy-brands.js says which), in its realistic paint (brands.js).
      const train = TOY ? buildToy(stale ? { ...style, colours: plain.colours } : style, { lit })
        : buildTrain({ ...(stale ? { ...style, colours: plain.colours } : style), model: toyFor(brand).model }, { lit });
      joinParts(train);
      if (stale) {
        train.traverse((o) => {
          if (!o.isMesh) return;
          if (!faded.has(o.material)) faded.set(o.material, Object.assign(o.material.clone(), { transparent: true, opacity: 0.4, depthWrite: false }));
          o.material = faded.get(o.material);
        });
      }
      // Each car (a child of the model): where it sits and how far it reaches along the train, for bending.
      train.updateMatrixWorld(true);
      for (const c of train.children) {
        const box = new THREE.Box3().setFromObject(c);
        c.userData.p0 = c.position.toArray();
        c.userData.span = [box.min.y, box.max.y];
      }
      const size = new THREE.Box3().setFromObject(train).getSize(new THREE.Vector3());
      train.userData.width = size.x;
      train.userData.length ??= size.y;   // the realistic models don't say; measured (front towards +y)
      templates.set(key, train);
    }
    return templates.get(key);
  };

  // Set each car of train t's model on the track: its middle where the track is at its place along the train, turned
  // to face from its back end to its front end along the track. k: the model's enlargement (model-size.js). The
  // model itself isn't turned then; its cars carry the direction. False when the track isn't known far enough back;
  // otherwise where each car lies on the ground, [back lon, back lat, front lon, front lat] (for taps, map.js).
  const R = Math.PI / 180, M = 111195;
  // A train's own lift, in metres at real size: 0 to 6 steps of 5 cm, fixed by its id.
  const LIFT_M = 0.05, LIFT_STEPS = 7;
  const liftOf = id => { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return (h % LIFT_STEPS) * LIFT_M; };
  function bend(object, t, k) {
    if (!along) return false;
    const kx = Math.cos(t.lat * R);
    const placed = [], cars = [];
    for (const c of object.children) {
      const y0 = c.userData.p0[1], [b, f] = c.userData.span;
      const mid = along(t.id, y0 * k), back = along(t.id, b * k), front = along(t.id, f * k);
      if (!mid || !back || !front) return false;
      const dx = (front.lon - back.lon) * kx, dy = front.lat - back.lat;
      cars.push([back.lon, back.lat, front.lon, front.lat]);
      placed.push([c, ((mid.lon - t.lon) * kx * M) / k, ((mid.lat - t.lat) * M) / k,
        dx || dy ? Math.atan2(dx, dy) : (t.bearing ?? 0) * R]);
    }
    object.rotation.z = 0;
    for (const [c, x, y, heading] of placed) {
      c.position.set(x, y, c.userData.p0[2]);
      c.rotation.z = -heading;
    }
    return cars;
  }

  return {
    id: 'trains-3d',
    type: 'custom',
    outlines: () => outlines,
    renderingMode: '3d',

    onAdd(m, gl) {
      map = m;
      camera = new THREE.Camera();
      scene = new THREE.Scene();
      // A warm sun from the south-west and above, and the sky's light from straight above with a warmer bounce from
      // the ground (2026-11-18, the faceted trains: roofs, sides and noses read apart). Until then the sky light came
      // from the side (three.js's own "up" is y; the map's is z).
      const sun = new THREE.DirectionalLight(0xfff6ea, 2.0);
      sun.position.set(-0.6, -0.8, 1.2);
      const sky = new THREE.HemisphereLight(0xf2f5ff, 0xa1978a, 1.5);
      sky.position.set(0, 0, 1);
      scene.add(sun, sky);
      // (every object's place worked out by place() once a frame, not again by three.js as it draws; 2026-12-02)
      scene.matrixWorldAutoUpdate = false;
      sun.updateMatrixWorld(); sky.updateMatrixWorld();
      // The soft shadows under the cars: one flat, blurred patch per car, all drawn in one go (one instanced part).
      shadows = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), shadowPaint(), SHADOW_MAX);
      shadows.count = 0;
      shadows.frustumCulled = false;
      shadows.renderOrder = -2;   // first: under the ring and the models
      scene.add(shadows);
      ring = new THREE.Mesh(new THREE.BufferGeometry(), ringPaint);
      ring.visible = false;
      ring.renderOrder = -1;   // before the models; they cover it where they lie over it
      scene.add(ring);
      antialias = Boolean(gl.getContextAttributes?.()?.antialias);
      renderer = renderers.get(gl);
      if (!renderer) {
        renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true });
        renderer.autoClear = false;
        renderers.set(gl, renderer);
      }
      // For checks (tools, dev mode only): how many separate parts and triangles the last frame drew.
      // (the trains' own canvas's renderer when they were last drawn there)
      if (import.meta.env.DEV) window.__3d = { calls: () => drawnBy().info.render.calls, triangles: () => drawnBy().info.render.triangles, light: () => Boolean(owns.get(map.getCanvas())?.dirty), draws: () => draws };
    },

    // The layer is taken off the map (a settings change): its trains leave the scene. The renderer and the built
    // models stay for the next layer. The ring is this layer's own, so its shape and paint are let go.
    onRemove() {
      for (const entry of shown.values()) scene.remove(entry.object);
      shown.clear();
      outlines.clear();
      if (ring) {
        scene.remove(ring);
        ring.geometry.dispose();
        ring = null;
        ringShare = null;
      }
      ringPaint.dispose();
      if (shadows) { scene.remove(shadows); shadows.geometry.dispose(); shadows.dispose(); shadows = null; }
      clearOwn();
      last = null;
    },

    render(gl, args) {
      // (on their own canvas only while the camera keeps still: a moving camera draws the whole map anyway, and one canvas
      // is less for the phone to lay together; so a pan, a zoom or a followed train draw them into the map as before)
      const key = cameraKey(), still = last?.key === key, may = modelsAt(map.getZoom()) && light(), mc = map.getCanvas();
      // (made, and its drawing programs prepared, as soon as it may be used: not in the frame the camera stops; let go
      // after OWN_IDLE_MS where it may not)
      if (may && !owns.has(mc) && ownCanvas(mc, antialias)) owns.get(mc).renderer.compileAsync(scene, camera).catch(() => {});
      const held = owns.get(mc);
      if (held?.renderer) {
        if (may) { clearTimeout(held.idle); held.idle = 0; }
        else if (!held.idle) held.idle = setTimeout(() => releaseOwn(mc), OWN_IDLE_MS);
      }
      const own = still && may ? ownCanvas(map.getCanvas(), antialias) : null;
      last = { matrix: Array.from(args.defaultProjectionData.mainMatrix), key, own: Boolean(own) };
      place(last.matrix);
      if (own) { drawOwn(own); return; }
      clearOwn();
      if (!shown.size) return;
      renderer.resetState();
      renderer.render(scene, camera);
      draws++;
    },

    // Only the trains moved (the camera as the map's last frame had it, and that frame drew them on their own canvas):
    // drawn there alone, the map left as it is. False when that can't be (the map must draw: src/map.js then asks it to;
    // after a move that first drawing puts them on their own canvas).
    drawAlone() {
      if (!map || !last?.own || !modelsAt(map.getZoom()) || !light() || cameraKey() !== last.key) return false;
      const own = ownCanvas(map.getCanvas(), antialias);
      if (!own) return false;
      place(last.matrix);
      drawOwn(own);
      return true;
    },
    drawCount: () => draws,
    // Are the trains on their own canvas now (the frame meter)?
    onOwn: () => Boolean(map && owns.get(map.getCanvas())?.dirty),
    // The map's style is about to be swapped (light/dark): its layers go without onRemove, so the trains' canvas is
    // emptied here, or the trains would stay on the screen while the new base map comes (the code review of 2026-12-01).
    release() { clearOwn(); last = null; },
    cameraKey: () => (map ? cameraKey() : null),
  };

  // (the renderer the trains were last drawn with: their own canvas's or the map's)
  function drawnBy() { const own = owns.get(map.getCanvas()); return own?.dirty && own.renderer ? own.renderer : renderer; }
  // The camera as it is now: the trains may be drawn alone only with the camera the map's last frame was drawn with.
  function cameraKey() {
    const c = map.getCenter(), cv = map.getCanvas();
    return `${c.lng},${c.lat},${map.getZoom()},${map.getBearing()},${map.getPitch()},${cv.width},${cv.height}`;
  }
  // The trains on their own canvas: as large as the map's, cleared, then drawn (nothing in view: cleared once).
  function drawOwn(own) {
    own.onLost = onLost;   // (this layer's: a settings change makes a new one)
    const mc = map.getCanvas(), c = own.canvas;
    if (c.width !== mc.width || c.height !== mc.height) { own.renderer.setPixelRatio(1); own.renderer.setSize(mc.width, mc.height, false); }
    if (c.style.width !== mc.style.width || c.style.height !== mc.style.height) Object.assign(c.style, { width: mc.style.width, height: mc.style.height });
    if (!shown.size) {
      if (own.dirty) { own.renderer.clear(); own.dirty = false; c.style.display = 'none'; }
      return;
    }
    own.renderer.render(scene, camera);
    own.dirty = true;
    if (c.style.display) c.style.display = '';   // (also after its graphics memory came back: the code review of 2026-12-01)
    draws++;
  }
  // The trains' own canvas emptied (the trains are drawn into the map again, or not at all).
  function clearOwn() {
    const own = map && owns.get(map.getCanvas());
    if (own?.renderer && own.dirty && !own.lost) { own.renderer.clear(); own.dirty = false; own.canvas.style.display = 'none'; }
  }
  // Every train in view set in its place for the camera given by matrix (the map's own, from its frame).
  function place(matrix) {
      const zoom = map.getZoom();
      const wanted = new Set();
      if (modelsAt(zoom)) {
        // Everything is placed relative to the middle of the view, in metres: x east, y north, z up.
        const origin = MercatorCoordinate.fromLngLat(map.getCenter(), 0);
        const s = origin.meterInMercatorCoordinateUnits();
        // How much each model is enlarged: src/model-size.js (metres per pixel at this zoom).
        const metresPerPx = EARTH * Math.cos(map.getCenter().lat * Math.PI / 180) / (512 * 2 ** zoom);
        const b = map.getBounds();
        const padLon = (b.getEast() - b.getWest()) * 0.2, padLat = (b.getNorth() - b.getSouth()) * 0.2;

        for (const t of getTrains()) {
          if (t.lon < b.getWest() - padLon || t.lon > b.getEast() + padLon ||
              t.lat < b.getSouth() - padLat || t.lat > b.getNorth() + padLat) continue;
          wanted.add(t.id);
          let entry = shown.get(t.id);
          const key = keyOf(t);
          if (!entry || entry.key !== key) {
            if (entry) scene.remove(entry.object);
            entry = { object: templateFor(key).clone(), key };
            shown.set(t.id, entry);
            scene.add(entry.object);
          }
          const m = MercatorCoordinate.fromLngLat([t.lon, t.lat], 0);
          const k = modelScale({ toy: TOY, zoom, metresPerPx, length: entry.object.userData.length, s: settings });
          // Lifted a few centimetres (times its enlargement) by its id: two models that overlap where trains meet
          // no longer share a height, so their surfaces don't flicker against each other (Max, 2026-11-16).
          entry.object.position.set((m.x - origin.x) / s, -(m.y - origin.y) / s, liftOf(t.id) * k);
          entry.object.scale.setScalar(k);
          // (its cars set on the track only when the train or its size changed: between two refreshes of the trains a
          // moving camera drew them again in every frame with the same answers, three track lookups a car; 2026-12-02)
          let cars = entry.cars;
          if (entry.bentFor !== t || entry.bentK !== k) {
            cars = entry.cars = bend(entry.object, t, k);
            entry.bentFor = t; entry.bentK = k;
            if (!cars) {
              entry.object.rotation.z = -THREE.MathUtils.degToRad(t.bearing ?? 0);
              for (const c of entry.object.children) { c.position.fromArray(c.userData.p0); c.rotation.z = 0; }
            }
          }
          outlines.set(t.id, { lon: t.lon, lat: t.lat, bearing: t.bearing ?? 0,
            length: entry.object.userData.length * k, width: (entry.object.userData.width ?? templateFor(key).userData.width ?? 3) * k, cars: cars || null });
        }

        for (const id of wanted) shown.get(id)?.object.updateMatrixWorld(true);
        // The shadows: one under each car, as long as the car, a little wider, where the car is (bent trains too).
        if (shadows) {
          let n = 0;
          const one = new THREE.Matrix4(), local = new THREE.Matrix4();
          for (const id of wanted) {
            const entry = shown.get(id);
            if (!entry) continue;
            const w = entry.object.userData.width ?? 3;
            for (const c of entry.object.children) {
              if (n >= SHADOW_MAX) break;
              const [y0, y1] = c.userData.span, cy = (y0 + y1) / 2 - c.userData.p0[1];
              local.makeScale(w + 1.6, y1 - y0 + 1.4, 1).setPosition(0, cy, 0.03);
              shadows.setMatrixAt(n++, one.multiplyMatrices(c.matrixWorld, local));
            }
          }
          shadows.count = n;
          // (only those in use sent to the graphics chip, not all SHADOW_MAX; 2026-12-02)
          shadows.instanceMatrix.clearUpdateRanges();
          shadows.instanceMatrix.addUpdateRange(0, Math.max(1, n) * 16);
          shadows.instanceMatrix.needsUpdate = true;
          shadows.updateMatrixWorld();
        }

        // The selected train's ring, on the ground under its model.
        const sel = selection?.(), o = sel && shown.has(sel.id) ? outlines.get(sel.id) : null;
        if (o) {
          const radius = o.length / 2 + RING_MARGIN_PX * metresPerPx;
          const share = Math.min(0.5, Math.round(RING_PX * metresPerPx / radius * 200) / 200);
          if (share !== ringShare) {
            ringShare = share;
            ring.geometry.dispose();
            ring.geometry = new THREE.RingGeometry(1 - share, 1, 96);
          }
          ring.position.copy(shown.get(sel.id).object.position).setZ(0.05);
          ring.scale.setScalar(radius);
          ringPaint.color.set(sel.colour);
          ringPaint.opacity = sel.faded ? 0.45 : 1;
          ring.visible = true;
          ring.updateMatrixWorld();
        } else ring.visible = false;

        const toMap = new THREE.Matrix4()
          .makeTranslation(origin.x, origin.y, origin.z)
          .scale(new THREE.Vector3(s, -s, s));
        camera.projectionMatrix = new THREE.Matrix4().fromArray(matrix).multiply(toMap);
      }
      for (const [id, entry] of shown) if (!wanted.has(id)) { scene.remove(entry.object); shown.delete(id); }
      for (const id of outlines.keys()) if (!wanted.has(id)) outlines.delete(id);
  }
}
