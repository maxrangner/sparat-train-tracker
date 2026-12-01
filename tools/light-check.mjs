// The trains on their own canvas close in (src/trains-3d.js, Max's weaker phone, 2026-12-01): the same picture, less
// drawing. On the replay at phone size, close in over Stockholm C:
// 1. still: the map is drawn only a few times a second while the trains, on their own canvas, are drawn as they move;
// 2. a pan: the trains go back into the map at once (their canvas hidden), and onto their own canvas once it rests;
// 3. the same moment (the page's clock held) drawn both ways, the trains on their own canvas and in the map as before:
//    the two screenshots the same to within rounding, with trains on the screen.
// node tools/light-check.mjs (with npm run dev; PAGE= for another port)
import { launch, address, sleep, PHONE, RUSH_HOUR } from './lib/browser.mjs';
import { openTrainByNumber } from './lib/screen.mjs';

const fails = [], notes = [];
const expect = (ok, what) => { (ok ? notes : fails).push(what); };
const browser = await launch();
try {
  const page = await browser.newPage();
  await page.setViewport(PHONE);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(address({ replay: RUSH_HOUR, lang: 'en', theme: 'dark' }), { waitUntil: 'domcontentloaded' });
  for (let t0 = Date.now(); Date.now() - t0 < 40000; await sleep(400)) {
    if (await page.evaluate(() => (window.__trains?.count ?? 0) > 0 && Boolean(window.__map?.loaded())).catch(() => false)) break;
  }
  await page.evaluate(() => window.__map.jumpTo({ center: [18.0585, 59.3308], zoom: 15, pitch: 55, bearing: 0 }));
  // (the 3D code comes a few seconds after the map)
  for (let t0 = Date.now(); Date.now() - t0 < 20000 && !(await page.evaluate(() => Boolean(window.__3d))); ) await sleep(300);
  await sleep(3000);

  // 1. Still: the map's drawings and the trains' over 3 s.
  const still = await page.evaluate(async () => {
    let mapDraws = 0;
    const on = () => mapDraws++;
    window.__map.on('render', on);
    const d0 = window.__3d.draws();
    await new Promise(r => setTimeout(r, 3000));
    window.__map.off('render', on);
    return { map: mapDraws / 3, trains: (window.__3d.draws() - d0) / 3, own: window.__3d.light() };
  });
  expect(still.own, still.own ? 'still: the trains are on their own canvas' : 'still: the trains are not on their own canvas');
  expect(still.map <= 8, `still: the map drawn ${still.map.toFixed(1)} times a second (at most 8; about 40 before)`);
  expect(still.trains >= 10, `still: the trains drawn ${still.trains.toFixed(1)} times a second (at least 10: they move)`);

  // 2. A pan: in the map while it moves, on their own canvas again once it rests.
  const pan = await page.evaluate(async () => {
    const own = () => document.querySelector('.trains-own');
    window.__map.panBy([160, 60], { duration: 1500, easing: t => t });
    await new Promise(r => setTimeout(r, 750));
    const mid = own()?.style.display;
    await new Promise(r => setTimeout(r, 2000));
    return { mid, after: own()?.style.display, light: window.__3d.light() };
  });
  expect(pan.mid === 'none', pan.mid === 'none' ? 'a pan: the trains drawn into the map while it moves' : `a pan: their own canvas shown mid-pan (${pan.mid})`);
  expect(pan.after !== 'none' && pan.light, pan.light ? 'after the pan: on their own canvas again' : 'after the pan: not back on their own canvas');

  // 3. The same moment both ways (as it is, then with a train open: its ring on the ground under it).
  async function sameMoment(what) {
    await page.evaluate(() => { window.__heldNow = Date.now(); window.__realNow = Date.now; Date.now = () => window.__heldNow; });
    await sleep(1200);
    const shot = async () => { await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))); return page.screenshot({ encoding: 'base64' }); };
    const a = await shot();
    const ownA = await page.evaluate(() => window.__3d.light() && window.__3d.calls());
    await page.evaluate(() => window.__light(false));
    await sleep(800);
    const b = await shot();
    const ownB = await page.evaluate(() => window.__3d.light());
    await page.evaluate(() => { window.__light(true); Date.now = window.__realNow; });
    expect(ownA > 0 && !ownB, `${what}: drawn on their own canvas (${ownA} parts) and in the map (own canvas ${ownB ? 'still used' : 'not used'})`);
    const diff = await page.evaluate(async (a, b) => {
      const load = src => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.src = `data:image/png;base64,${src}`; });
      const [ia, ib] = await Promise.all([load(a), load(b)]);
      const px = (img) => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0); return g.getImageData(0, 0, c.width, c.height).data; };
      const da = px(ia), db = px(ib);
      let off = 0, worst = 0;
      for (let i = 0; i < da.length; i += 4) {
        const d = Math.max(Math.abs(da[i] - db[i]), Math.abs(da[i + 1] - db[i + 1]), Math.abs(da[i + 2] - db[i + 2]));
        if (d > 3) off++;
        if (d > worst) worst = d;
      }
      return { off, share: off / (da.length / 4), worst };
    }, a, b);
    expect(diff.share < 0.001, `${what}, both ways: ${diff.off} pixels differ by more than 3 of 255 (${(diff.share * 100).toFixed(3)} %; at most 0.1 %), the largest difference ${diff.worst}`);
  }
  await sameMoment('the same moment');
  // (a moving train near the middle opened by its number; the camera then holds it, close in as before)
  const number = await page.evaluate(() => {
    const c = window.__map.getCenter(), kx = Math.cos(c.lat * Math.PI / 180), reports = new Map(window.__trains.reports().filter(Boolean).map(r => [r.id, r]));
    const near = (window.__last3d ?? []).filter(t => !t.stale && reports.get(t.id)?.number)
      .sort((p, q) => Math.hypot((p.lon - c.lng) * kx, p.lat - c.lat) - Math.hypot((q.lon - c.lng) * kx, q.lat - c.lat));
    return near.length ? String(reports.get(near[0].id).number) : null;
  });
  if (number) {
    await openTrainByNumber(page, number);
    await page.evaluate(() => window.__map.jumpTo({ zoom: 15, pitch: 55 }));
    await sleep(1500);
    const open = await page.evaluate(() => window.__stack.top()?.startsWith('train:'));
    expect(open, open ? `train ${number} opened` : `train ${number} could not be opened`);
    if (open) { await sleep(2500); await sameMoment('a train open'); }
  }
  expect(!errors.length, errors.length ? `page errors: ${errors.join(' | ')}` : 'no page errors');
} finally {
  await browser.close();
}
for (const n of notes) console.log(`ok    ${n}`);
for (const f of fails) console.log(`FAIL  ${f}`);
console.log(fails.length ? 'light-check FAILED' : 'light-check ok');
process.exit(fails.length ? 1 : 0);
