// The open train's label keeps its side while the map is being moved, and chooses it again only in the frame's own
// call (2026-12-01, found in the films, Max's pick A): the map's 'move' call came before the station names had been
// placed for the new view, so a name still standing where the label was about to go made the label hop round its train
// and glide back 0.2 s later (a few quick drags in a hundred). Here that moment is made on purpose, every time: the
// label's last look over 200 ms ago (the page held for that long), then the map moved in one jump so that the label's
// place lands where a name stood a frame ago. Then, once the names are placed again, the label lies clear of them.
// node tools/label-side-check.mjs (with npm run dev; PAGE= for another port)
import { launch, address, sleep, PHONE, CARD_HOUR } from './lib/browser.mjs';
import { toRest, openTrainByNumber, fingerDrag } from './lib/screen.mjs';

const fails = [], notes = [];
const expect = (ok, what) => { (ok ? notes : fails).push(what); };
const browser = await launch();
try {
  const page = await browser.newPage();
  await page.setViewport(PHONE);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(address({ replay: CARD_HOUR, lang: 'en', view: '13/59.33/18.06' }), { waitUntil: 'domcontentloaded' });
  for (let t0 = Date.now(); Date.now() - t0 < 40000; await sleep(400)) {
    if (await page.evaluate(() => (window.__trains?.count ?? 0) > 0 && Boolean(window.__map?.loaded())).catch(() => false)) break;
  }
  await sleep(2500);

  // A train near Stockholm C, opened by its number, with station names on the screen round it.
  const numbers = await page.evaluate(() => {
    const C = [18.0585, 59.3308], kx = Math.cos(C[1] * Math.PI / 180);
    const near = (window.__last3d ?? []).map(x => ({ id: x.id, d: Math.hypot((x.lon - C[0]) * kx, x.lat - C[1]) })).sort((a, b) => a.d - b.d);
    const reports = new Map(window.__trains.reports().filter(Boolean).map(r => [r.id, r]));
    return [...new Set(near.map(x => String(reports.get(x.id)?.number ?? '')).filter(Boolean))].slice(0, 8);
  });
  let opened = null;
  for (const n of numbers) {
    await toRest(page);
    if (!(await openTrainByNumber(page, n))) continue;
    await sleep(1500);
    const ok = await page.evaluate(() => {
      const l = document.querySelector('.sel-label');
      return Boolean(l && !l.hidden && l.offsetWidth) && document.querySelectorAll('.station-name').length >= 2;
    });
    if (ok) { opened = n; break; }
  }
  expect(opened, opened ? `a train opened (${opened}) with station names on the screen` : 'no train could be opened with station names on the screen');

  if (opened) {
    // The camera let go of the train first (it holds a followed train where it is on the screen): the train dragged off
    // the screen, as a finger would, then the map put back where it was.
    const back = await page.evaluate(() => { const c = window.__map.getCenter(); return [c.lng, c.lat]; });
    await fingerDrag(page, { x: 60, y: 130 }, { x: 380, y: 150 }, { steps: 12 });
    await sleep(1200);
    await page.evaluate(c => window.__map.jumpTo({ center: c }), back);
    await sleep(1500);
    expect(await page.evaluate(() => !window.__followFocus()), 'the camera let go of the train, dragged off the screen');
    // Five jumps, each onto another name: the side as it was, and as it is right after the map's 'move' call.
    const runs = [];
    for (let i = 0; i < 5; i++) {
      const r = await page.evaluate(async (i) => {
        const m = window.__map, l = document.querySelector('.sel-label');
        const lr = l.getBoundingClientRect();
        const names = [...document.querySelectorAll('.station-name')].map(e => e.getBoundingClientRect())
          .filter(n => n.width && Math.abs(n.x + n.width / 2 - (lr.x + lr.width / 2)) < 250 && Math.abs(n.y + n.height / 2 - (lr.y + lr.height / 2)) < 350);
        if (!names.length) return null;
        const n = names[i % names.length];
        const dx = n.x + n.width / 2 - (lr.x + lr.width / 2), dy = n.y + n.height / 2 - (lr.y + lr.height / 2);
        const before = l.className, tf0 = [...document.querySelectorAll('.station-name')].map(e => e.style.transform).join();
        const t0 = performance.now();
        while (performance.now() - t0 < 260) { /* the page held: the label's last look is over 200 ms old */ }
        const c = m.getCanvas(), mid = [c.clientWidth / 2, c.clientHeight / 2];
        m.jumpTo({ center: m.unproject([mid[0] - dx, mid[1] - dy]) });   // everything on the map moves by (dx, dy)
        const after = l.className, namesMoved = tf0 !== [...document.querySelectorAll('.station-name')].map(e => e.style.transform).join();
        // then the map drawn at once (its names placed for the new view, as in a drag's own frame) and the frames of the
        // next 0.6 s watched: a side chosen then is a real one, not a hop (the code review of 2026-12-01). A hop is a
        // change that goes back, or more than one change: the fault was a hop round the train and back 0.2 s later.
        // (until 2026-12-02 any change in the three frames after counted: on a busy PC the frame placing the names comes
        // a frame late and the label's real move off a name fell inside them, "up" -> "down" and staying; the 0.10.0
        // release's check)
        m.redraw();
        const later = [];
        for (const t1 = performance.now(); performance.now() - t1 < 600 || later.length < 3;) { await new Promise(r => requestAnimationFrame(r)); later.push(l.className); }
        const seq = [after, ...later].filter((c, k, a) => !k || c !== a[k - 1]);
        return { before, after, later: seq.slice(1), hop: seq.length > 2 || (seq.length === 2 && seq[1] === before && before !== after), dx: Math.round(dx), dy: Math.round(dy), namesMoved };
      }, i);
      if (!r) continue;
      runs.push(r);
      await sleep(900);   // names placed again, the label's look in the frame
    }
    const hops = runs.filter(r => r.before !== r.after || r.hop);
    const moved = runs.filter(r => r.later.length).length;
    expect(runs.length >= 3, `${runs.length} jumps onto a name's place made`);
    expect(runs.every(r => !r.namesMoved), 'in each jump the names were still where the frame before put them (the moment made)');
    expect(!hops.length, hops.length
      ? `the label changed side in the map's move call, or hopped in the 0.6 s after it, ${hops.length} of ${runs.length} times (${hops.map(h => `"${h.before}" -> "${h.after}" -> ${h.later.map(c => `"${c}"`).join(' -> ') || 'kept'}`).join(', ')})`
      : `the label kept its side in the map's move call and never hopped in the 0.6 s after it, in all ${runs.length} jumps (${moved} moved once off a name, in the frame)`);

    // Once the names are placed for the view, the label is clear of them (its side is still chosen, in the frame).
    const clear = await page.evaluate(() => {
      const l = document.querySelector('.sel-label').getBoundingClientRect();
      return ![...document.querySelectorAll('.station-name')].map(e => e.getBoundingClientRect())
        .some(n => n.width && n.left < l.right && l.left < n.right && n.top < l.bottom && l.top < n.bottom);
    });
    expect(clear, clear ? 'settled, the label lies clear of every station name' : 'settled, the label lies over a station name');
  }
  expect(!errors.length, errors.length ? `page errors: ${errors.join(' | ')}` : 'no page errors');
} finally {
  await browser.close();
}
for (const n of notes) console.log(`ok    ${n}`);
for (const f of fails) console.log(`FAIL  ${f}`);
console.log(fails.length ? 'label-side-check FAILED' : 'label-side-check ok');
process.exit(fails.length ? 1 : 0);
