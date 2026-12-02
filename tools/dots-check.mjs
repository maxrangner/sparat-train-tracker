// The dots while the live map moves (2026-12-01, Max's weaker phone, a Moto g54: "general low fps"). Until then every dot
// was sent to the map again 30 times a second through each pan and zoom, and the map rebuilt every dot tile in view
// each time; now a moving map sends as a still one (src/map.js sendDots and trainsEvery's stillRule, src/frame.js).
// On the rush-hour replay, phone size:
//   1  a pan far out sends the dots a few times a second, not 30 (it fails when the old sending comes back), and the
//      labels' groups not at all until the map rests
//   1b out from close in where no train moves (the clock held): the labels' groups are sent once the map rests
//   2  a fast pan: a train the move brings onto the screen is in the map's dots within a tenth of a second (looked for
//      30 times a second: without that it waited for the still map's pace, up to a second)
//   3  each drawn dot against its train's place in that frame, through a pan and a zoom in: within a pixel
// --measure only prints (for a before/after against another folder's page).
// node tools/dots-check.mjs (with npm run dev; PAGE= for another port).
import { launch, openMap, sleep, PHONE } from './lib/browser.mjs';

const measure = process.argv.includes('--measure');
const fails = [], notes = [];
const expect = (ok, what) => { (ok || measure ? notes : fails).push(what); };
const browser = await launch();
try {
  const page = await openMap(browser, { size: PHONE, replay: true, theme: 'light', view: '5.5/60.5/16' });
  // What the drops (src/dots-gl.js, the page's own since 2026-12-02; the map's source until then) and the labels' groups
  // are sent: counted, and the drops' ids as held now.
  await page.evaluate(() => {
    const map = window.__map, w = window.__sent = { dots: 0, groups: 0, held: new Set() };
    const dots = window.__dots, groups = map.getSource('train-groups');
    const set = dots.set.bind(dots), setGroups = groups.setData.bind(groups);
    dots.set = (f) => { w.dots++; w.held = new Set(f.map(x => x.properties.id)); return set(f); };
    groups.setData = (d) => { w.groups++; return setGroups(d); };
  });
  const jump = (center, zoom) => page.evaluate(([c, z]) => window.__map.jumpTo({ center: c, zoom: z, bearing: 0, pitch: 0 }), [center, zoom]);
  const glide = (center, zoom, ms) => page.evaluate(([c, z, d]) => window.__map.easeTo({ center: c, zoom: z, duration: d, easing: t => t }), [center, zoom, ms]);
  // (the map at rest, its tiles in: a count started mid-glide or mid-load is another count)
  const rest = async () => { for (let t0 = Date.now(); Date.now() - t0 < 8000; await sleep(100)) if (await page.evaluate(() => !window.__map.isMoving() && window.__map.areTilesLoaded())) break; await sleep(1200); };

  // ---- 1. A pan far out ----
  await jump([14.5, 57.5], 5.5); await rest();
  await page.evaluate(() => { window.__sent.dots = 0; window.__sent.groups = 0; });
  await glide([18.5, 62.5], 5.5, 4000);
  await sleep(3900);
  const far = await page.evaluate(() => ({ ...window.__sent, held: window.__sent.held.size, moving: window.__map.isMoving() }));
  expect(far.moving, `the far-out pan still going when counted (${far.moving})`);
  expect(far.dots / 3.9 <= 4, `a pan far out (zoom 5.5): the dots sent ${(far.dots / 3.9).toFixed(1)} times a second (want 4 or fewer; 30 until 2026-12-01)`);
  expect(far.groups === 0, `... and the labels' groups ${far.groups} times while it moved (want 0: they wait for the map to rest)`);
  await rest();
  // (since 2026-12-02 the labels further out are the page's, live too, placed under the drops as drawn: no groups are sent
  // to the map; once the map rests every label lies under a drop on the screen)
  const labelsOnDrops = () => page.evaluate(() => {
    const drops = [...window.__dots.placed().values()], box = document.querySelector('#map').getBoundingClientRect();
    const labels = [...document.querySelectorAll('.past-label')].map(e => { const r = e.getBoundingClientRect(); return { x: (r.left + r.right) / 2 - box.left, y: r.top - box.top }; });
    return { n: labels.length, off: labels.filter(l => !drops.some(d => Math.abs(d.x - l.x) < 60 && l.y - d.y > 0 && l.y - d.y < 30)).length };
  });
  const after = await labelsOnDrops();
  expect(after.off === 0, `... once the map rests, every label lies under a drop (${after.n} labels at zoom 5.5, where they start from 6; ${after.off} with no drop above them)`);

  // ---- 1b. Out from close in where no train moves: the labels' groups sent again once the map rests ----
  // (the page's clock held, so no dot changes on the way out; the code review of 2026-12-01: they stayed where they were
  // before the zoom in)
  // (a forest in Norrland: no train near the view on the way out either, so nothing else sends the dots)
  await page.evaluate(() => window.__map.jumpTo({ center: [16.5, 64.5], zoom: 13.5 }));
  await sleep(2500);
  await page.evaluate(() => { window.__heldNow = Date.now(); window.__realNow = Date.now; Date.now = () => window.__heldNow; window.__sent.groups = 0; });
  await sleep(600);
  await page.evaluate(() => window.__map.easeTo({ zoom: 11, duration: 800 }));
  await rest();
  await sleep(600);
  const out = await page.evaluate(() => { Date.now = window.__realNow; return window.__sent.groups; });
  await sleep(2000);   // (the clock let go: the trains catch up on the seconds it was held, a heavy frame; not in the pans below)
  const outLabels = await labelsOnDrops();
  expect(outLabels.off === 0, `out from zoom 13.5 to 11 with no train near: ${outLabels.off} labels left with no drop above them (want 0; the map's labels stayed where they were before the zoom, 2026-12-01)`);
  void out;

  // ---- 2. A fast pan: trains coming onto the screen ----
  // Each frame: every drawn train whose place is on the screen, is it among the map's dots? The longest any stayed out.
  const watch = () => page.evaluate(() => {
    const m = window.__map, w = window.__watch = { out: new Map(), longest: 0, seen: 0, stop: false };
    const step = (ts) => {
      const W = m.getCanvas().clientWidth, H = m.getCanvas().clientHeight;
      for (const x of window.__last3d ?? []) {
        const p = m.project([x.lon, x.lat]);
        if (p.x < 0 || p.y < 0 || p.x > W || p.y > H) { w.out.delete(x.id); continue; }
        w.seen++;
        if (window.__sent.held.has(x.id)) { w.out.delete(x.id); continue; }
        if (!w.out.has(x.id)) w.out.set(x.id, ts);
        w.longest = Math.max(w.longest, ts - w.out.get(x.id));
      }
      if (!w.stop) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  const watched = () => page.evaluate(() => { const w = window.__watch; w.stop = true; return { longest: Math.round(w.longest), seen: w.seen }; });
  const fast = [];
  for (const [name, from, to, zoom, ms] of [['zoom 7, Skåne to Norrland in 1.5 s', [13.5, 56.0], [19.5, 63.5], 7, 1500], ['zoom 9, Göteborg to Stockholm in 2 s', [12.0, 57.7], [18.06, 59.33], 9, 2000]]) {
    await jump(from, zoom); await rest();
    await watch();
    await glide(to, zoom, ms);
    await sleep(ms + 300);
    const r = await watched();
    fast.push(r);
    expect(r.seen > 50 && r.longest <= 100, `a fast pan (${name}): a train on the screen without its dot for ${r.longest} ms at most (want 100 or less; ${r.seen} train-frames on the screen)`);
  }

  // ---- 3. Each drawn dot against its train ----
  // The train's place in that very frame (its simulation moved on to now, as the open train's is) against the dot the
  // map drew for it, in screen pixels.
  const offsets = (ms) => page.evaluate((ms) => new Promise((done) => {
    const m = window.__map, offs = [], t0 = performance.now();
    let frames = 0, missing = 0;
    const step = () => {
      const W = m.getCanvas().clientWidth, H = m.getCanvas().clientHeight, t = window.__now() - window.__trains.DELAY_MS;
      const got = new Map(m.queryRenderedFeatures({ layers: ['train-dots'] }).map(f => [f.properties.id, f.geometry.coordinates]));
      for (const x of window.__last3d ?? []) {
        const now = window.__trains.placedOne(x.id, t);
        if (!now) continue;
        const p = m.project([now.lon, now.lat]);
        if (p.x < 8 || p.y < 8 || p.x > W - 8 || p.y > H - 8) continue;
        const c = got.get(x.id);
        if (!c) { missing++; continue; }
        const q = m.project(c);
        offs.push(Math.hypot(p.x - q.x, p.y - q.y));
      }
      frames++;
      if (performance.now() - t0 < ms) requestAnimationFrame(step); else done({ frames, missing, offs });
    };
    requestAnimationFrame(step);
  }), ms);
  const moves = [
    ['still, zoom 11', [18.0585, 59.3308], 11, null, null, 3000],
    ['a pan at zoom 11', [17.7, 59.25], 11, [18.0585, 59.3308], 11, 3000],
    ['a pan at zoom 8', [16.2, 58.9], 8, [18.0, 59.6], 8, 3000],
    ['in from zoom 8 to 12 in 3 s', [17.6, 59.2], 8, [18.0585, 59.3308], 12, 3000],
    ['in from zoom 6 to 11 in 1.2 s', [17.6, 59.2], 6, [18.0585, 59.3308], 11, 1200],
  ];
  for (const [name, from, z0, to, z1, ms] of moves) {
    await jump(from, z0); await rest();
    if (to) await glide(to, z1, ms);
    const r = await offsets(ms);
    const o = Float64Array.from(r.offs).sort(), q = f => (o.length ? o[Math.floor(f * (o.length - 1))] : NaN);
    const line = `${name}: a drawn dot off its train: median ${q(0.5).toFixed(2)} px, 99 % ${q(0.99).toFixed(2)}, most ${q(1).toFixed(2)} (${o.length} dot-frames in ${r.frames} frames; on the screen with no dot drawn: ${r.missing})`;
    // (a dot is sent again when its train has moved a quarter pixel, and reaches the picture a few frames later
    // through the map's worker; through a fast zoom the tiles shown are a zoom behind for a moment)
    expect(o.length > 20 && q(0.99) <= 1, `${line} (want 99 % within 1 px)`);
    await rest();
  }
  expect(!page.errors.length, `page errors: ${page.errors.slice(0, 3).join(' | ') || 'none'}`);
} finally { await browser.close(); }

for (const n of notes) console.log(`  ${measure ? '    ' : 'ok  '} ${n}`);
for (const f of fails) console.log(`  FAIL ${f}`);
console.log(fails.length ? `dots-check: ${fails.length} failed` : measure ? 'dots-check: measured only' : 'dots-check ok: a moving map sends its dots as a still one, none late onto the screen, each within a pixel of its train');
process.exit(fails.length ? 1 : 0);
