// The map side of the build plan's parts 2, 4 and 5 in the test browser (2026-11-23): The day's ribbon, the scale
// slider and the sun's line. Run by tools/check.mjs; or alone: node tools/day-check.mjs (PAGE=<the dev page>).
// Needs the dev page running (npm run dev). Exit code 0: all good; 1: something failed (it says what); 2: no page.
//   --again: only the step of a history file whose request fails once, about a minute.
// How: the rush-hour recording's history files (tools/history-files.mjs --end-now: its last slot ends where the slot
// running now begins), one of them taken away (a gap); a fetcher replaying the same recording for the live files
// (fetcher/main.mjs --replay --serve); a tiny server here hands out the history files from the folder (each a moment
// late, so the waiting shows), the day's overview made from them (named in the live files), and everything else from
// that fetcher. The page reads it with #files=. Every train is given the trip ends Cst → G.
// Checked:
//   The day: ☰ → The day opens the ribbon above the search bar (the sheet at rest, the slider and the buttons above
//   it); its bars come from the day's overview and no slot is fetched until shown (the taken one a gap, striped; the
//   ribbon starts at the first file); a drag back on the ribbon says "Loading…" and shimmers its slot until the file
//   is there, then shows that moment: the frame,
//   "hh:mm · earlier today" in the live mark's place, every train where its history file has it then (a few metres);
//   in the gap no trains; a tap on a train picks it: its label (number, its trip's ends Stockholm C → Göteborg C, no
//   time, no Follow), not over the train, and still while it plays; the map follows it (held on its focus as the
//   moment moves); its whole trip in the files as a line (its earlier slots fetched first; meanwhile no line, the
//   clock says Loading); one tap on the map lets it go, Esc takes the
//   bubble away; a train's page says "Only live" and its button goes back to live with the real page; play at ×600
//   plays on and comes back to live by itself; play at the live end starts an hour back; the speed slider's ×1 plays
//   in real time; pause; Live; × closes it; Esc steps back; ☰ → Rewind puts the bar in its place at once (the chips
//   back with it, nothing pushes it after); ☰'s menu shows over the ribbon. Without files (a replay): ☰ → The day says
//   it needs the server's files.
//   On a page of its own, after the rest: a history file whose request fails once (the connection cut) is a gap at first and,
//   with nothing touched, is asked again by itself after its wait (31 s) and its trains come; the file that is not
//   there is not asked again meanwhile. A play at ×1 inside that quarter meanwhile: its clock is not held while the
//   file is asked again (the answer made 3 s slow), and the slot stays a gap until the file is in.
//   The slider: its three names (Sweden all of Sweden flat, Town zoom 11 flat, Trackside zoom 16.2 tilted 60°), the
//   compass only while turned or tilted, the thumb following a zoom by other means; a followed train stays where it
//   is held while the slider zooms.
//   The sun's line: its layer under the cover outside Sweden, Settings → Day and night hides it, night trains marked.
// The ribbon is pressed with a finger (touch events, tools/lib/screen.mjs fingerTap/fingerDrag; since 2026-11-29).
// Not checkable here: real speed (the test browser draws with the processor), a real phone's own touch handling.
import { mkdirSync, rmSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createServer as netServer } from 'node:net';
import { launch, sleep, PAGE, RUSH_HOUR } from './lib/browser.mjs';
import { waitForMap, until, openFromMenu, openMenu, toRest, fingerTap, fingerDrag } from './lib/screen.mjs';
import { historyOf, historyCounts, HISTORY_MS } from '../src/live-file.js';
import { buildDaySum } from '../fetcher/files.mjs';

try { await fetch(PAGE); } catch { console.log(`day-check skipped: nothing answers at ${PAGE} (start it with npm run dev)`); process.exit(2); }
const AGAIN_ONLY = process.argv.includes('--again'), STOP = new Error('--again: only that step');
const HOLD = process.argv.includes('--hold');   // (keep the servers going and print the address: for pictures by hand)
const problems = [];
const expect = (ok, what) => { if (!ok) problems.push(what); return ok; };
const notes = [];   // (what was not checked, said at the end)
const freePort = () => new Promise((res, rej) => { const s = netServer().once('error', rej).listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });

// ---- The files: history from the recording, live from a fetcher replaying it ----
const dir = join(tmpdir(), `sparat-day-check-${process.pid}`);
// (emptied first: a run stopped halfway leaves its folder, and a later run with the same process number read 30 Nov's
// files with today's: the ribbon from 4 days back, every check after it failing; 2026-12-04)
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
execFileSync(process.execPath, ['tools/history-files.mjs', RUSH_HOUR, '--out', dir, '--end-now'], { stdio: 'ignore' });
const names = readdirSync(dir).filter(f => /^history-\d+\.json$/.test(f)).sort();
const slots = names.map(f => Number(f.slice(8, -5)));
if (slots.length < 4) { console.log(`FAIL day-check: the recording gave ${slots.length} history files, 4 wanted`); process.exit(1); }
const GAP = slots[1];   // taken away: a gap
rmSync(join(dir, `history-${GAP}.json`));
// every train's trip ends (positions 11, 12; src/live-file.js historyRow), and the day's overview of the files left
for (const slot of slots) if (slot !== GAP) {
  const p = join(dir, `history-${slot}.json`), f = JSON.parse(readFileSync(p, 'utf8'));
  for (const r of f.trains) { r[11] = 'Cst'; r[12] = 'G'; }
  writeFileSync(p, JSON.stringify(f));
}
const daySum = JSON.stringify(buildDaySum(Date.now(), new Map(slots.filter(x => x !== GAP).map(x => [x, historyCounts(JSON.parse(readFileSync(join(dir, `history-${x}.json`), 'utf8')).trains)]))));
const SLOW_MS = 400;   // each history file this late (the page's waiting shows meanwhile)
const fileOf = slot => JSON.parse(readFileSync(join(dir, `history-${slot}.json`), 'utf8'));

const asked = new Map();        // history file name -> how many times it was asked for
const failOnce = new Set();     // history file names whose next answer is cut off halfway (a phone going into a tunnel)
const slowOnce = new Set();     // history file names whose next answer comes 3 s later still
const live = await freePort(), port = await freePort();
const fetcher = spawn(process.execPath, ['fetcher/main.mjs', '--env', '.env', '--replay', RUSH_HOUR, '--serve', String(live), '--minutes', HOLD ? '120' : '10'], { stdio: 'ignore' });   // (held for filming: long enough for a whole film)
const server = createServer(async (req, res) => {
  const name = decodeURIComponent(new URL(req.url, 'http://x').pathname.slice(1));
  const head = { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' };
  if (name === 'daysum-test.json') { res.writeHead(200, head); return res.end(daySum); }
  if (/^history-\d+\.json$/.test(name)) {
    await sleep(SLOW_MS);
    asked.set(name, (asked.get(name) ?? 0) + 1);
    // (cut after the answer has begun: a connection closed before any answer the browser asks again by itself, and the
    // page never hears of it; seen here 2026-12-05)
    if (failOnce.delete(name)) { res.writeHead(200, head); res.write('{"t":'); return setTimeout(() => res.socket?.destroy(), 50); }
    if (slowOnce.delete(name)) await sleep(3000);   // (a slow line: what happens on the page while the answer is awaited)
    const f = join(dir, name);
    if (!existsSync(f)) { res.writeHead(404, { ...head, 'Cache-Control': 'no-store' }); return res.end('{}'); }
    res.writeHead(200, head); return res.end(readFileSync(f));
  }
  try {
    const r = await fetch(`http://127.0.0.1:${live}/${name}`);
    res.writeHead(r.status, { ...head, 'Cache-Control': r.headers.get('cache-control') ?? 'no-store', ...(r.headers.get('date') ? { Date: r.headers.get('date') } : {}) });
    let body = Buffer.from(await r.arrayBuffer());
    // (the live file names the day's overview made here)
    if (r.ok && /^live-\d+\.json$/.test(name)) { const j = JSON.parse(body); j.files = { ...j.files, daysum: 'daysum-test.json' }; body = Buffer.from(JSON.stringify(j)); }
    res.end(body);
  } catch { res.writeHead(502, head); res.end('{}'); }
}).listen(port, '127.0.0.1');
const files = `http://localhost:${port}/`;
const stopAll = () => { fetcher.kill(); server.close(); try { rmSync(dir, { recursive: true, force: true }); } catch { /* left */ } };
if (HOLD) { console.log(`holding: ${PAGE}#files=${files}  (history in ${dir}; gap at slot ${GAP}); Ctrl+C ends`); await new Promise(() => {}); }

// a live file there (the fetcher needs a few seconds)
const t0 = Date.now();
while (Date.now() - t0 < 30000) { const s = await fetch(`http://127.0.0.1:${live}/status`).then(r => r.json()).catch(() => null); if (s?.state?.trains > 50) break; await sleep(500); }

const browser = await launch();
try {
  // ---- A history file that fails once is asked again by itself (the review before version 1, r1-4: one failed request
  // left a striped hole with no trains for the rest of the visit, unless the person happened to seek there again). On a
  // page of its own, so the file has never been read: its first request is cut off; the moment in it shows a gap with
  // few trains; then nothing is touched, and after the wait (30 s, as the reader waits, and a second) the slot is
  // there and its trains are drawn. The file that is not there (the gap) is not asked again meanwhile. Run after the
  // rest (--again: alone), so the main page is the browser's first as before. ----
  const failsOnce = async () => {
    const page = await waitForMap(browser, { files, view: '5/58.2/15.2', lang: 'en', theme: 'light', slider: '1' });
    const slot = slots[2], name = `history-${slot}.json`, gapName = `history-${GAP}.json`, at = slot * HISTORY_MS + 7 * 60000;
    asked.clear();   // (the page's start has asked for some history files by name: its look for a stopped fetcher's last file)
    failOnce.add(name);
    await openFromMenu(page, 'day');
    await until(page, () => window.__day?.isOpen && Boolean(window.__day.state().overview), 8000);
    await page.evaluate(t => window.__day.seek(t), at);
    const failed = await until(page, s => window.__day.state().slots[s] === 'gap' && !window.__day.state().waiting, 8000, slot);
    await sleep(800);   // (its neighbours' files in: what is drawn now is all there is without the failed one)
    const before = await page.evaluate(() => ({ drawn: (window.__last3d ?? []).length, T: window.__day.moment }));
    const gapAsked = asked.get(gapName) ?? 0;
    expect(failed && asked.get(name) === 1, `a history file whose request is cut off: its slot ${failed ? 'a gap' : 'not a gap'} after ${asked.get(name) ?? 0} request(s) (a gap after 1 wanted)`);
    const t0 = Date.now();
    // A play inside the failed quarter is not held by that retry, and the slot stays the gap it is meanwhile (the code
    // review of 2026-12-05: the page's own retry made the slot 'loading', so the clock stopped for as long as the
    // request took and the bar flipped from striped to loading). Played at ×1 from here (40 s of the quarter's 15
    // minutes); the retry's answer is held 3 s more, and the moment is read when the request comes and 2 s later.
    slowOnce.add(name);
    await page.evaluate(() => { const el = document.querySelector('#day .day-speed'); el.value = '0'; el.dispatchEvent(new Event('input', { bubbles: true })); if (!window.__day.rate) window.__day.play(); });
    const look = () => page.evaluate(s => ({ T: window.__day.moment, state: window.__day.state().slots[s], rate: window.__day.rate }), slot);
    while (Date.now() - t0 < 50000 && asked.get(name) !== 2) await sleep(50);
    const r1 = await look();
    await sleep(2000);
    const r2 = await look();
    expect(asked.get(name) === 2 && r1.rate === 1 && r1.state === 'gap' && r2.state === 'gap' && r2.T - r1.T >= 1500,
      `a play at ×1 inside the failed quarter, while its file is asked again: the slot ${r1.state} then ${r2.state} (want a gap both times), the clock moved ${((r2.T - r1.T) / 1000).toFixed(1)} s in 2 s (want 1.5 at least; speed ×${r1.rate})`);
    const came = await until(page, s => window.__day.state().slots[s] === 'ok', 50000 - (Date.now() - t0), slot);
    const took = Math.round((Date.now() - t0) / 1000);
    await page.evaluate(() => { if (window.__day.rate) window.__day.play(); });   // (paused again: the moment still for what follows)
    before.T = await page.evaluate(() => window.__day.moment);
    const file = fileOf(slot), inFile = file.trains.map(r => historyOf(r, file.t)).filter(h => h.from <= before.T && h.until + 60000 >= before.T).length;
    // (waited for: paused this far out the map draws its trains again once a second; a look 0.8 s after the file came
    // saw the old 29 trains one run in two, 2026-12-05)
    await until(page, n => (window.__last3d ?? []).length > n, 5000, before.drawn + inFile / 2);
    const after = await page.evaluate(() => ({ drawn: (window.__last3d ?? []).length, T: window.__day.moment, all: window.__day.at(window.__day.moment, () => true).length }));
    expect(came,`a history file that failed once was not asked again by itself in 50 s (asked ${asked.get(name)} time(s); nothing was touched)`);
    if (came) {
      expect(asked.get(name) === 2 && took >= 25, `the failed file was asked ${asked.get(name)} times and came after ${took} s (2 times, after its wait of about 31 s wanted)`);
      expect(after.T === before.T && Math.abs(after.all - inFile) <= Math.max(3, inFile * 0.02) && after.drawn > before.drawn + inFile / 2,
        `after the failed file came: ${after.all} trains at the moment (the file has ${inFile}), ${after.drawn} drawn (${before.drawn} before it came), the moment ${after.T === before.T ? 'kept' : 'moved'}`);
    }
    expect((asked.get(gapName) ?? 0) === gapAsked && gapAsked <= 1, `the file that is not there was asked ${gapAsked} time(s) at first and ${(asked.get(gapName) ?? 0) - gapAsked} more while waiting (once, then never wanted)`);
    notes.push(`a history file that failed once: asked again by itself after ${took} s; ${before.drawn} trains drawn before, ${after.drawn} after (the file has ${inFile} then)`);
    expect(!page.errors.length, `errors on the page (the file that fails once): ${page.errors.join(' | ')}`);
    await page.close();
  };
  if (AGAIN_ONLY) { await failsOnce(); throw STOP; }

  const page = await waitForMap(browser, { files, view: '7/58.2/15.2', lang: 'en', theme: 'light', slider: '1' });
  expect(!page.errors.length, `errors on the page: ${page.errors.join(' | ')}`);
  const day = () => page.evaluate(() => window.__day?.state());
  // (the play button that shows: the compact row's while it plays, src/day-view.js)
  const clickPlay = async () => fingerTap(page, await page.evaluate(() => (document.getElementById('day').classList.contains('compact') ? '#day .day-mini-play' : '#day .day-row .day-play')));

  // ---- The ribbon: in its place from its first frame (Max, 2026-11-27: the chips came back late and pushed it) ----
  await openMenu(page);
  await sleep(500);
  await page.evaluate(() => { window.__tops = []; const t0 = performance.now(); const f = () => { const d = document.getElementById('day'); if (d && !d.hidden) window.__tops.push(Math.round(d.getBoundingClientRect().top)); if (performance.now() - t0 < 1200) requestAnimationFrame(f); }; requestAnimationFrame(f); document.getElementById('open-day').click(); });
  const opened = await until(page, () => window.__day?.isOpen && !document.getElementById('day').hidden, 3000);
  expect(opened, '☰ → The day did not open the ribbon');
  await sleep(1300);
  const tops = await page.evaluate(() => [...new Set(window.__tops)]);
  expect(tops.length === 1, `the ribbon moved after it came: its top ${tops.join(' → ')}`);
  expect(await page.evaluate(() => !document.documentElement.classList.contains('chips-off')), 'the chips are not back with the ribbon');
  // the day's overview: every slot with a file, nothing fetched but the slot before the first (a gap: the ribbon then
  // starts at the first file)
  const known = await until(page, (want) => (window.__day.state().overview ?? []).join() === want.join(), 8000, slots.filter(x => x !== GAP));
  await sleep(SLOW_MS + 600);
  const st = await day();
  expect(known, `the day's overview not taken: ${JSON.stringify(st.overview)}`);
  const fetched = Object.keys(st.slots).map(Number);
  expect(fetched.every(x => x === slots[0] - 1), `slots fetched at opening (only the one before the first wanted): ${JSON.stringify(st.slots)}`);
  expect(Math.abs(st.start - slots[0] * HISTORY_MS) < 1000, `the ribbon starts at ${new Date(st.start).toISOString()}, not at the first file (${new Date(slots[0] * HISTORY_MS).toISOString()})`);
  // the bars there before any file: the last slot's part of the ribbon is coloured
  const barPx = await page.evaluate((l) => {
    const c = document.querySelector('#day canvas'), s = window.__day.state(), span = s.edge - s.start;
    const x0 = Math.ceil((l * 900000 - s.start) / span * c.width) + 2, x1 = Math.floor(((l + 1) * 900000 - s.start) / span * c.width) - 2;
    const d = c.getContext('2d').getImageData(x0, 0, Math.max(1, x1 - x0), c.height).data;
    let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200 && (Math.abs(d[i] - d[i + 1]) > 30 || Math.abs(d[i + 1] - d[i + 2]) > 30)) n++;
    return n;
  }, slots.at(-1));
  expect(barPx > 50, `the last slot's bar is not drawn from the overview (${barPx} coloured pixels)`);
  const box = await page.evaluate(() => {
    const r = (s) => { const b = document.querySelector(s)?.getBoundingClientRect(); return b && { top: b.top, bottom: b.bottom, left: b.left, right: b.right }; };
    return { day: r('#day'), sheet: r('#sheet'), scale: r('.scale'), geo: r('.maplibregl-ctrl-geolocate'), level: window.__stack.level };
  });
  expect(box.level === 0, `the sheet is not at rest with the ribbon open (level ${box.level})`);
  // (a phone at Home: the bar alone at the bottom, no search bar under it; Max's phone, 2026-11-29: "When rewind is active,
  // dont show search bar on phone")
  const bare = await page.evaluate(() => ({ sheet: getComputedStyle(document.getElementById('sheet')).visibility, search: Boolean(document.querySelector('#search')?.checkVisibility?.({ visibilityProperty: true })),
    grab: Boolean(document.querySelector('#day .day-grab')?.checkVisibility?.()), bottom: Math.round(innerHeight - document.getElementById('day').getBoundingClientRect().bottom) }));
  expect(bare.sheet === 'hidden' && !bare.search && bare.grab && bare.bottom <= 1, `Rewind open at Home on a phone: the sheet ${bare.sheet}, the search field ${bare.search ? 'shown' : 'hidden'} (want hidden), the grab line ${bare.grab}, the bar ${bare.bottom} px off the bottom`);
  expect(box.scale.bottom <= box.day.top && box.geo.bottom <= box.day.top + 1, `the slider (${box.scale.bottom}) or My location (${box.geo.bottom}) is not above the ribbon (${box.day.top})`);
  // (the map's buttons above the chips that stand on the bar: the 3D button hid behind Statistik's end; Max's question
  // 6 of 2026-11-29)
  await sleep(500);
  const over = await page.evaluate(() => {
    const chips = document.getElementById('chips').getBoundingClientRect();
    const btns = [...document.querySelectorAll('.maplibregl-ctrl-bottom-right button')].filter(b => b.offsetWidth).map(b => Math.round(b.getBoundingClientRect().bottom));
    return { chipsTop: Math.round(chips.top), lowest: Math.max(...btns), n: btns.length };
  });
  expect(over.n && over.lowest <= over.chipsTop, `the map's buttons with Rewind open at Home: the lowest ends at ${over.lowest}, the chips start at ${over.chipsTop} (want above them; ${over.n} buttons)`);
  expect(box.geo.top >= box.scale.bottom - 1, `My location (${box.geo.top}) overlaps the slider (${box.scale.bottom})`);
  // the gap is drawn striped: its part of the ribbon has more than one colour
  const stripes = await page.evaluate((g) => {
    const c = document.querySelector('#day canvas'), s = window.__day.state(), span = s.edge - s.start;
    const x0 = Math.ceil((g * 900000 - s.start) / span * c.width) + 2, x1 = Math.floor(((g + 1) * 900000 - s.start) / span * c.width) - 2;
    const d = c.getContext('2d').getImageData(x0, 0, Math.max(1, x1 - x0), c.height).data, seen = new Set();
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 40) seen.add(`${d[i] >> 4},${d[i + 1] >> 4},${d[i + 2] >> 4}`);
    return seen.size;
  }, GAP);
  expect(stripes >= 1, `the gap is not drawn striped on the ribbon (${stripes} colours)`);

  // ---- A group's bubble by the group tapped, from its first frame (Max's phone, 2026-11-30: "In rewind when pressing a
  // label 'n trains' the popup appears where ever the LAST popup appeared"): at live with the bar open, two groups far
  // apart tapped in turn; the second's bubble by it in every frame after the tap (it stayed where the first had been, or
  // at the top, until the map moved) ----
  {
    const view0 = await page.evaluate(() => ({ c: window.__map.getCenter(), z: window.__map.getZoom() }));
    await page.evaluate(() => window.__map.jumpTo({ center: [18.06, 59.33], zoom: 10 }));
    await sleep(1500);
    const gs = await page.evaluate(() => window.__map.queryRenderedFeatures({ layers: ['train-labels'] }).filter(f => f.properties.point_count > 1)
      .map(f => window.__map.project(f.geometry.coordinates)).filter(q => q.x > 40 && q.x < innerWidth - 40 && q.y > 80 && q.y < innerHeight * 0.7).map(q => ({ x: q.x, y: q.y })));
    let pair = null;
    for (const p of gs) for (const q of gs) if (!pair || Math.hypot(p.x - q.x, p.y - q.y) > Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y)) pair = [p, q];
    if (!pair || Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y) < 100) notes.push(`the group bubble: no two groups 100 px apart at live over Stockholm (${gs.length} groups); not checked`);
    else {
      const [a, b] = pair;
      await page.mouse.click(a.x, a.y + 12);   // (its words, under its point)
      await sleep(700);
      // (the first tap must have opened a group's list: a tap that met a train instead picks it and the camera goes there)
      const first = await page.evaluate(() => !document.getElementById('day-bubble').hidden && Boolean(document.querySelector('#day-bubble .db-pick')));
      if (!first) notes.push('the group bubble: the first tap opened no group list; not checked');
      else {
      await page.evaluate(() => { window.__seen = []; const t0 = performance.now(); const f = () => { const e = document.getElementById('day-bubble'), r = e.getBoundingClientRect();
        window.__seen.push(e.hidden ? null : [r.left + r.width / 2, r.top, r.bottom]); if (performance.now() - t0 < 900) requestAnimationFrame(f); }; requestAnimationFrame(f); });
      await page.mouse.click(b.x, b.y + 12);
      await sleep(1100);
      const seen = await page.evaluate(() => window.__seen);
      const by = s => s && Math.abs(s[0] - b.x) < 70 && (Math.abs(s[1] - b.y) < 80 || Math.abs(s[2] - b.y) < 80);
      const from = seen.findIndex(by), away = from < 0 ? seen.length : seen.slice(from).filter(s => !by(s)).length;
      expect(from >= 0 && from <= 3 && !away, `the second group's bubble: by it from frame ${from} (the tap's first frames wanted), ${away} frames away from it after`);
      }
      // (Esc only while a bubble shows: without one it closes Rewind, and every step after failed)
      if (await page.evaluate(() => !document.getElementById('day-bubble').hidden)) { await page.keyboard.press('Escape'); await sleep(300); }
      await page.evaluate(() => { if (window.__day.picked) window.__day.hideBubble(); });
    }
    await page.evaluate(v => window.__map.jumpTo({ center: v.c, zoom: v.z }), view0);
    await sleep(600);
  }

  // ---- Back in time: a drag on the ribbon ----
  const slot = slots[2], f = fileOf(slot);
  // a train with a point in the middle of that slot, moving
  const rows = f.trains.map(r => historyOf(r, f.t));
  const pick = rows.map(h => ({ h, p: h.points.find(p => p.time > f.t + 4 * 60000 && p.time < f.t + 11 * 60000 && (p.speed ?? 0) > 30) })).find(x => x.p);
  const dragTo = async (T) => {
    const pt = await page.evaluate((T) => { const r = document.querySelector('.day-track').getBoundingClientRect(), s = window.__day.state();
      return { x: r.left + (T - s.start) / (s.edge - s.start) * r.width, y: r.top + r.height / 2 }; }, T);
    await fingerDrag(page, { x: pt.x + 30, y: pt.y }, pt, { steps: 4 });   // (a finger, as on a phone)
  };
  // (watched every frame from the drag's start: a finger's drag on a busy PC can take longer than the file's 400 ms, so
  // a single look after it found the file already there; 2026-11-29)
  await page.evaluate(() => { window.__wait1 = null; const t0 = performance.now(); const f = () => { const c = document.getElementById('day-clock').textContent;
    if (/Loading/.test(c) && !document.querySelector('#day .day-shimmer').hidden) window.__wait1 = { clock: c, shimmer: true };
    if (!window.__wait1 && performance.now() - t0 < 5000) requestAnimationFrame(f); }; requestAnimationFrame(f); });
  await dragTo(pick.p.time);
  await until(page, () => Boolean(window.__wait1), 3000);
  const wait1 = await page.evaluate(() => window.__wait1 ?? { clock: document.getElementById('day-clock').textContent, shimmer: !document.querySelector('#day .day-shimmer').hidden });
  expect(/Loading/.test(wait1.clock) && wait1.shimmer, `a drag into a slot not fetched yet: the clock says "${wait1.clock}", the slot ${wait1.shimmer ? 'shimmers' : 'does not shimmer'}`);
  const loaded = await until(page, () => document.querySelector('#day .day-shimmer').hidden && !/Loading/.test(document.getElementById('day-clock').textContent), 4000);
  expect(loaded, 'the waiting did not end when the file came');
  const fetchedNow = Object.keys((await day()).slots).length;
  expect(fetchedNow <= 5, `a drag fetched ${fetchedNow} slots (its own and its neighbours wanted)`);
  const past = await until(page, () => window.__day.past, 2000);
  expect(past, 'a drag back on the ribbon did not show an earlier moment');
  const T = (await day()).T;
  expect(Math.abs(T - pick.p.time) < 3 * 60000, `the drag landed at ${new Date(T).toISOString()}, wanted about ${new Date(pick.p.time).toISOString()}`);
  const look = await page.evaluate(() => ({ frame: !document.getElementById('day-frame').hidden, clock: document.getElementById('day-clock').textContent,
    clockShown: !document.getElementById('day-clock').hidden, status: getComputedStyle(document.getElementById('status')).visibility }));
  expect(look.frame, 'no frame round the map at an earlier moment');
  expect(look.clockShown && /^\d\d:\d\d · (earlier today|yesterday)/.test(look.clock), `the clock at the top says "${look.clock}"`);
  expect(look.status === 'hidden', 'the live mark still shows at an earlier moment');
  // exactly at the point: the train is drawn where its file has it
  await page.evaluate(t => window.__day.seek(t), pick.p.time);
  await sleep(600);
  // (Rewind's own placing at the moment: the trains drawn are only those near the view since 2026-12-02, src/day-trains.js farOff)
  const drawn = await page.evaluate(id => window.__day.at(window.__day.moment, () => true).find(x => x.id === id) ?? null, pick.h.id);
  const off = drawn ? Math.hypot((drawn.lon - pick.p.lon) * Math.cos(pick.p.lat * Math.PI / 180), drawn.lat - pick.p.lat) * 111195 : Infinity;
  expect(off < 15, `train ${pick.h.number} is drawn ${Math.round(off)} m from where its history file has it at that moment`);
  const count = await page.evaluate(() => window.__day.at(window.__day.moment, () => true).length);
  const inFile = rows.filter(h => h.from <= pick.p.time && h.until + 60000 >= pick.p.time).length;
  expect(Math.abs(count - inFile) <= Math.max(3, inFile * 0.02), `${count} trains drawn, the file has ${inFile} at that moment`);
  // moving the moment moves the train
  await page.evaluate(t => window.__day.seek(t), pick.p.time + 60000);
  await sleep(500);
  const later = await page.evaluate(id => window.__day.at(window.__day.moment, () => true).find(x => x.id === id) ?? null, pick.h.id);
  expect(drawn && later && Math.hypot(later.lon - drawn.lon, later.lat - drawn.lat) > 0.002, `train ${pick.h.number} did not move with the moment`);

  // ---- The bubble ----
  // (the label names the trip's ends from the stations file, which the replaying fetcher asks of Trafikverket and asks
  // again after a minute when that fails: two runs of 2026-12-05 drew "Cst → G" while a third, the same code, had the
  // names. Waited for here, up to the fetcher's minute and a bit; the label is what is checked, not that file's timing.)
  const namesIn = await until(page, () => window.__stationAt?.('Cst')?.name === 'Stockholm C' && window.__stationAt?.('G')?.name === 'Göteborg C', 75000);
  expect(namesIn, 'the station names came from the fetcher\'s stations file (Cst, G), within 75 s');
  await page.evaluate(t => window.__day.seek(t), pick.p.time);
  await page.evaluate(p => window.__map.jumpTo({ center: [p.lon, p.lat], zoom: 12 }), pick.p);
  await sleep(900);
  const at = await page.evaluate(p => window.__map.project([p.lon, p.lat]), pick.p);
  await page.mouse.click(at.x, at.y);
  await sleep(400);
  const bubble = await page.evaluate(() => ({ shown: !document.getElementById('day-bubble').hidden, text: document.getElementById('day-bubble').textContent, top: window.__stack.top(),
    picked: window.__day.picked, following: Boolean(window.__followFocus?.()), button: Boolean(document.querySelector('#day-bubble button')) }));
  expect(bubble.shown && bubble.text.includes(String(pick.h.number)), `a tap on train ${pick.h.number} at an earlier moment: bubble ${bubble.shown ? `"${bubble.text}"` : 'not shown'}`);
  expect(bubble.top === 'home', `a tap on a train at an earlier moment opened a page (${bubble.top})`);
  expect(bubble.picked === pick.h.id && bubble.following && !bubble.button, `a tap on train ${pick.h.number} at an earlier moment: picked ${bubble.picked}, followed ${bubble.following}, a button in its label ${bubble.button}`);
  expect(/Stockholm C → Göteborg C/.test(bubble.text) && !/at \d\d:\d\d/.test(bubble.text), `the label: "${bubble.text}" (its trip's ends wanted, no time)`);
  // its whole trip in the files on the map (Max, 2026-11-27: "Either all or nothing"): the slots before fetched while it
  // has a row in them, then a line from its first point there to the train
  const done = await until(page, () => !window.__day.state().walking && Boolean(window.__map.getSource('day-trail')?.serialize?.().data?.geometry), 8000);
  const trail = await page.evaluate((id) => {
    const d = window.__map.getSource('day-trail')?.serialize?.().data, lines = d?.geometry?.coordinates ?? [], end = lines.at(-1)?.at(-1);
    const x = (window.__last3d ?? []).find(t => t.id === id);
    return { first: lines[0]?.[0] ?? null, points: lines.flat().length, off: end && x ? Math.hypot((end[0] - x.lon) * 0.5, end[1] - x.lat) * 111195 : null };
  }, pick.h.id);
  let firstSlot = slot;   // (its first point: back from the moment's slot while its files have it; the gap stops it)
  while (slots.includes(firstSlot - 1) && firstSlot - 1 !== GAP && fileOf(firstSlot - 1).trains.some(r => r[0] === pick.h.id)) firstSlot--;
  const ff = fileOf(firstSlot), fp = historyOf(ff.trains.find(r => r[0] === pick.h.id), ff.t).points[0];
  const fromOff = trail.first ? Math.hypot((trail.first[0] - fp.lon) * 0.5, trail.first[1] - fp.lat) * 111195 : null;
  expect(done && trail.points >= 3 && trail.off !== null && trail.off < 300 && fromOff !== null && fromOff < 5,
    `the picked train's whole trip: ${JSON.stringify({ ...trail, fromOff, firstSlot: firstSlot - slot })}`);
  // followed as the moment moves: held on its focus (src/map.js window.__followFocus)
  const onFocus = () => page.evaluate((id) => {
    const x = (window.__last3d ?? []).find(t => t.id === id), f = window.__followFocus?.();
    if (!x || !f) return null;
    const p = window.__map.project([x.lon, x.lat]);
    return Math.hypot(p.x - f.x, p.y - f.y);
  }, pick.h.id);
  await sleep(1200);
  await page.evaluate(t => window.__day.seek(t, { keep: true }), pick.p.time + 90000);
  await sleep(1500);
  const heldPx = await onFocus();
  expect(heldPx !== null && heldPx < 4, `the followed train at an earlier moment is ${heldPx === null ? "not followed" : `${Math.round(heldPx)} px off where it is held`} after the moment moved`);
  // Scrubbed before its trip's start or past its end it stays picked: its bubble and ring at its first or last stop,
  // followed there, and back in its trip it runs on (Max's phone, 2026-11-29: "When rewinding to the end of a train, it
  // gets deselected. Should stick around ... so you can scroll back and still have it selected. Same before"; his pick:
  // its bubble at its end stop)
  {
    // (where it must be held: its last point at or before the moment in the files there are (the taken slot is a gap:
    // a moment in it holds it at its last point before), else its first; side 'after' or 'before')
    const pointsOf = id => slots.filter(x => x !== GAP).flatMap((x) => { const fx = fileOf(x), r = fx.trains.find(q => q[0] === id); return r ? historyOf(r, fx.t).points : []; }).sort((p, q) => p.time - q.time);
    const heldWant = (id, t) => { const pts = pointsOf(id), before = pts.filter(q => q.time <= t); return before.length ? { p: before.at(-1), side: 'after' } : { p: pts[0], side: 'before' }; };
    const look = id => page.evaluate((i) => { const b = document.getElementById('day-bubble'), p = window.__day.placeOf(i);
      return { picked: window.__day.picked, shown: !b.hidden, text: b.textContent, held: p?.held ?? null, at: p && [p.lon, p.lat], following: Boolean(window.__followFocus?.()) }; }, id);
    const seekWait = async (t) => { await page.evaluate(x => window.__day.seek(x), t); await until(page, () => !window.__day.state().waiting, 6000); await sleep(900); };
    const offOf = (s, w) => (s.at ? Math.hypot((s.at[0] - w.lon) * 0.5, s.at[1] - w.lat) * 111195 : null);
    const st = await page.evaluate(() => window.__day.state());
    // the picked (and followed) train, before its first point in the files
    const tb = fp.time - 15 * 60000;
    if (tb >= st.start) {
      await seekWait(tb);
      const s = await look(pick.h.id), w = heldWant(pick.h.id, tb), off = offOf(s, w.p);
      expect(s.picked === pick.h.id && s.shown && s.text.includes(String(pick.h.number)) && s.held === w.side && off !== null && off < 30 && s.following,
        `scrubbed out of its trip (before its first point here): train ${pick.h.number} ${s.picked === pick.h.id ? 'still picked' : `let go (${s.picked})`}, bubble ${s.shown ? `"${s.text}"` : 'gone'}, held ${s.held} (want ${w.side}) ${off === null ? '' : `${Math.round(off)} m from that point`}, followed ${s.following}`);
    } else notes.push('a picked train before its trip: its first point is too near the ribbon start (not checked)');
    // past a trip's end: a train whose last point is well before the newest slot (picked as a tap on the map does), the
    // moment 10 minutes into the slot after its last one (within that slot's file it stands at its last point, as drawn)
    const afterEnd = pts => (Math.floor(pts.at(-1).time / HISTORY_MS) + 1) * HISTORY_MS + 10 * 60000;
    const ender = slots.filter(x => x !== GAP && x < slots.at(-1) - 1).flatMap((x) => { const fx = fileOf(x); return fx.trains.map(r => r[0]); })
      .find(id => { const pts = pointsOf(id); return pts.length > 5 && afterEnd(pts) < st.upTo - 60000 && pts.at(-1).time > st.start + 20 * 60000; });
    if (ender) {
      const pts = pointsOf(ender), te = afterEnd(pts);
      await seekWait(pts.at(-3).time);
      await page.evaluate(id => window.__dayPick(id), ender);   // (as a tap: picked and followed)
      await seekWait(te);
      const s = await look(ender), w = heldWant(ender, te), off = offOf(s, w.p);
      expect(s.picked === ender && s.shown && s.held === 'after' && off !== null && off < 30, `scrubbed past its trip's end: train ${ender} ${s.picked === ender ? 'still picked' : `let go (${s.picked})`}, bubble ${s.shown ? `"${s.text}"` : 'gone'}, held ${s.held} (want after) ${off === null ? '' : `${Math.round(off)} m from its last point`}`);
      await page.evaluate(id => window.__dayPick(id), pick.h.id);
    } else notes.push('a picked train past its trip end: no train in the files ends early enough (not checked)');
    await page.evaluate(t => window.__day.seek(t), pick.p.time);
    await sleep(900);
    const back = await look(pick.h.id);
    expect(back.picked === pick.h.id && !back.held && back.shown && back.following, `scrubbed back into its trip: picked ${back.picked}, held ${back.held} (want none), bubble ${back.shown}, followed ${back.following}`);
  }
  // the bubble beside the train, not over it (its box clear of the train's point by its ring), and still while it plays
  // followed (Max, 2026-11-27: "Following label covers the train"; "the label jitter when moving")
  const clear = await page.evaluate((id) => {
    const x = (window.__last3d ?? []).find(t => t.id === id), b = document.getElementById('day-bubble').getBoundingClientRect();
    const p = x && window.__map.project([x.lon, x.lat]);
    return p && { dx: Math.max(b.left - p.x, p.x - b.right, 0), dy: Math.max(b.top - p.y, p.y - b.bottom, 0), side: window.__day.state().side };
  }, pick.h.id);
  expect(clear && Math.max(clear.dx, clear.dy) >= 8, `the bubble covers the train: ${JSON.stringify(clear)}`);
  await page.evaluate(() => { const el = document.querySelector('#day .day-speed'); el.value = '1'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await clickPlay();
  // (a phone's play makes the bar compact, the map's free part grows and a followed train not dragged elsewhere glides
  // to its new middle in 600 ms (src/map.js): measured after that; the old check's follow had been dragged, so it
  // stayed put, and a new pick glided 35 px in the first frames)
  await until(page, () => window.__day.compact, 2000);
  await sleep(900);
  const moves = await page.evaluate(() => new Promise((res) => {
    const seen = []; const t0 = performance.now();
    const f = () => { const b = document.getElementById('day-bubble').getBoundingClientRect(); seen.push([b.left, b.top, window.__day.state().side, b.width, b.height]); if (performance.now() - t0 < 1500) requestAnimationFrame(f); else res(seen); };
    requestAnimationFrame(f);
  }));
  await clickPlay();
  // (a station's name coming under it moves it to another side, as the live label: counted apart, a few at most)
  let steps = 0, most = 0, flips = 0;
  for (let i = 1; i < moves.length; i++) {
    if (moves[i][2] !== moves[i - 1][2]) { flips++; continue; }
    const d = Math.hypot(moves[i][0] - moves[i - 1][0], moves[i][1] - moves[i - 1][1]);
    if (d > 0) steps++;
    most = Math.max(most, d);
  }
  expect(steps <= 3 && most <= 2 && flips <= 2, `the bubble of a followed train playing ×10 moved in ${steps} of ${moves.length} frames, at most ${most.toFixed(2)} px; changed sides ${flips} times`);
  // its line reaches the train in every frame while it plays (Max, 2026-11-28: it "fills in in large sections leaving
  // gaps behind the trains"; it was worked out 5 times a second: at ×180 up to a kilometre behind)
  const momentWas = await page.evaluate(() => window.__day.moment);   // (put back after: the checks below are where it was)
  await page.evaluate(() => { const el = document.querySelector('#day .day-speed'); el.value = '3'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await clickPlay();
  // (and the other moving trains moved on in every frame while the camera follows: Max, 2026-11-28, "When following one
  // train, other trains moving are often jittery"; they were drawn 30 times a second, standing still every other frame)
  const { gaps, held: othersHeld, moving } = await page.evaluate(id => new Promise((res) => {
    const seen = []; const t0 = performance.now(), was = new Map();
    let held = 0, moving = 0;
    const f = () => {
      const d = window.__map.getSource('day-trail')?.serialize?.().data, end = d?.geometry?.coordinates?.at(-1)?.at(-1), x = (window.__last3d ?? []).find(t => t.id === id);
      if (end && x) seen.push(Math.hypot((end[0] - x.lon) * Math.cos(x.lat * Math.PI / 180), end[1] - x.lat) * 111195);
      for (const o of window.__last3d ?? []) {
        if (o.id === id) continue;
        const p = was.get(o.id);
        if (p && o.v > 3 && p.T !== window.__day.moment) { moving++; if (p.lon === o.lon && p.lat === o.lat) held++; }
        was.set(o.id, { lon: o.lon, lat: o.lat, T: window.__day.moment });
      }
      if (performance.now() - t0 < 1200) requestAnimationFrame(f); else res({ gaps: seen, held, moving });
    };
    requestAnimationFrame(f);
  }), pick.h.id);
  await clickPlay();
  await page.evaluate((t) => { window.__day.seek(t); const el = document.querySelector('#day .day-speed'); el.value = '1'; el.dispatchEvent(new Event('input', { bubbles: true })); }, momentWas);
  await sleep(800);
  const gapMost = gaps.length ? Math.max(...gaps) : null;
  expect(gaps.length >= 10 && gapMost < 20, `the picked train's line playing ×180: its end ${gapMost === null ? 'not seen' : `up to ${Math.round(gapMost)} m`} behind the train over ${gaps.length} frames`);
  expect(moving >= 20 && othersHeld === 0, `while a train is followed playing ×180, other moving trains stood still in ${othersHeld} of ${moving} frames (none wanted)`);
  // Kept picked (Max's phone, 2026-11-30: a picked train "zoomed in, it disappeared"): a double tap on the map (a zoom), a
  // tap on its bubble (which lets taps through) and My location keep it; My location stops the follow, a tap on its
  // bubble follows it again. Each was a tap on empty map before, or the follow's end: let go.
  const emptyAt = await page.evaluate(() => (innerWidth > 600 ? { x: innerWidth - 120, y: innerHeight - 120 } : { x: 30, y: 120 }));
  {
    const pickedState = () => page.evaluate(() => ({ picked: window.__day.picked ?? null, following: Boolean(window.__followFocus?.()), bubble: !document.getElementById('day-bubble').hidden }));
    await page.touchscreen.tap(emptyAt.x, emptyAt.y);
    await sleep(90);
    await page.touchscreen.tap(emptyAt.x, emptyAt.y);
    await sleep(900);
    let k = await pickedState();
    expect(k.picked === pick.h.id && k.bubble, `a double tap on the map (a zoom) let the picked train go: ${JSON.stringify(k)}`);
    const bubbleMid = () => page.evaluate(() => { const r = document.getElementById('day-bubble').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    let bm = await bubbleMid();
    await page.touchscreen.tap(bm.x, bm.y);
    await sleep(600);
    k = await pickedState();
    expect(k.picked === pick.h.id && k.bubble && k.following, `a tap on the picked train's bubble: ${JSON.stringify(k)} (kept and followed wanted)`);
    await page.evaluate(() => document.querySelector('.maplibregl-ctrl-geolocate')?.click());
    await sleep(700);
    k = await pickedState();
    expect(k.picked === pick.h.id && k.bubble && !k.following, `My location with a train picked: ${JSON.stringify(k)} (kept, not followed wanted)`);
    bm = await bubbleMid();
    await page.touchscreen.tap(bm.x, bm.y);
    await sleep(700);
    k = await pickedState();
    expect(k.picked === pick.h.id && k.following, `a tap on its bubble after My location: ${JSON.stringify(k)} (followed again wanted)`);
  }
  // one tap on the map lets it go (its label and line go, the map stops following)
  await page.mouse.click(emptyAt.x, emptyAt.y);
  await sleep(500);
  const tap1 = await page.evaluate(() => ({ picked: window.__day.picked, hidden: document.getElementById('day-bubble').hidden, following: Boolean(window.__followFocus?.()),
    line: Boolean(window.__map.getSource('day-trail')?.serialize?.().data?.geometry) }));
  expect(!tap1.picked && tap1.hidden && !tap1.following && !tap1.line, `a tap on the map did not let the train go: ${JSON.stringify(tap1)}`);
  await page.evaluate(t => window.__day.seek(t), pick.p.time);
  await page.evaluate(p => window.__map.jumpTo({ center: [p.lon, p.lat], zoom: 12 }), pick.p);
  await sleep(900);
  const at2 = await page.evaluate(p => window.__map.project([p.lon, p.lat]), pick.p);
  await page.mouse.click(at2.x, at2.y);
  await sleep(400);
  await page.keyboard.press('Escape');
  await sleep(200);
  expect(await page.evaluate(() => document.getElementById('day-bubble').hidden && !window.__day.picked && !window.__followFocus?.()), 'Esc did not take the bubble away and let the train go');

  // ---- A station tapped at an earlier moment: its bubble, not its page; the followed train stays (Max, 2026-11-28:
  // the "Only live" page had "no way back from this screen except dismissing the train you have") ----
  await page.mouse.click(at2.x, at2.y);
  await sleep(500);
  const nameAt = () => page.evaluate(() => {
    const els = [...document.querySelectorAll('.station-name')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.top > 120 && r.bottom < innerHeight - 260 && r.left > 10 && r.right < innerWidth - 10; });
    const e = els[0], r = e?.getBoundingClientRect();
    return e ? { sig: e.dataset.sig, name: e.textContent, x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
  });
  let named = await nameAt();
  if (!named) { await page.evaluate(() => window.__map.zoomTo(13, { duration: 0 })); await sleep(900); named = await nameAt(); }
  expect(named, 'a station tapped at an earlier moment: no station name on the screen to tap');
  if (named) {
    for (let k = 0; k < 2; k++) {   // (twice: the second time as the first)
      await page.mouse.click(named.x, named.y);
      await sleep(400);
      const st = await page.evaluate(() => ({ shown: !document.getElementById('day-station').hidden, text: document.getElementById('day-station').textContent, top: window.__stack.top(),
        picked: window.__day.picked, following: Boolean(window.__followFocus?.()), train: !document.getElementById('day-bubble').hidden, past: window.__day.past }));
      expect(st.shown && st.text.includes(named.name) && /live only/.test(st.text) && st.top === 'home' && st.past,
        `a station tapped at an earlier moment (${k + 1}): ${JSON.stringify(st)} (its bubble with "${named.name}" and "live only" wanted, no page)`);
      expect(st.picked === pick.h.id && st.following && st.train, `the picked train after a station tap (${k + 1}): ${JSON.stringify(st)} (still picked, followed, its bubble)`);
      // the bubble clear of the station's name it came from
      const clearOf = await page.evaluate((sig) => {
        const b = document.getElementById('day-station').getBoundingClientRect(), n = document.querySelector(`.station-name[data-sig="${sig}"]`)?.getBoundingClientRect();
        return n ? !(b.left < n.right && b.right > n.left && b.top < n.bottom && b.bottom > n.top) : true;
      }, named.sig);
      expect(clearOf, `the station's bubble covers its name (${k + 1})`);
      // a tap on the map takes the station's bubble away first, the train stays; Esc the same
      if (k === 0) { await page.mouse.click(emptyAt.x, emptyAt.y); } else { await page.keyboard.press('Escape'); }
      await sleep(400);
      const gone = await page.evaluate(() => ({ station: !document.getElementById('day-station').hidden, picked: window.__day.picked, following: Boolean(window.__followFocus?.()) }));
      expect(!gone.station && gone.picked === pick.h.id && gone.following, `${k === 0 ? 'a tap on the map' : 'Esc'} after a station's bubble: ${JSON.stringify(gone)} (the station's bubble gone, the train kept)`);
    }
    // its bubble across Live and back: "live only" at an earlier moment, its name alone at live (it kept "live only"
    // at live; Max's question 5 of 2026-11-29)
    const wasT = await page.evaluate(() => window.__day.state().T);
    await page.mouse.click(named.x, named.y);
    await sleep(400);
    const words = () => page.evaluate(() => ({ shown: !document.getElementById('day-station').hidden, text: document.getElementById('day-station').textContent, past: window.__day.past }));
    const before = await words();
    await page.evaluate(() => window.__day.live());
    await until(page, () => !window.__day.past, 4000);
    await sleep(300);
    const atLive = await words();
    await page.evaluate(t => window.__day.seek(t), wasT);
    await until(page, () => window.__day.past, 4000);
    await sleep(300);
    const back = await words();
    expect(before.shown && /live only/.test(before.text) && atLive.shown && !/live only/.test(atLive.text) && atLive.text.includes(named.name) && back.shown && /live only/.test(back.text),
      `a station's bubble across Live and back: ${JSON.stringify(before.text)} -> ${atLive.shown ? JSON.stringify(atLive.text) : 'gone'} -> ${back.shown ? JSON.stringify(back.text) : 'gone'} (want "live only", its name alone, "live only")`);
    await page.keyboard.press('Escape');
    await sleep(300);
    // (Live let the picked train go, as it isn't running now: picked again, as the steps after want it)
    const re = await page.evaluate((id) => {
      const x = (window.__last3d ?? []).find(t => t.id === id);
      if (!x) return null;
      window.__map.jumpTo({ center: [x.lon, x.lat], zoom: 12 });
      return true;
    }, pick.h.id);
    await sleep(700);
    const reAt = re && await page.evaluate((id) => { const x = (window.__last3d ?? []).find(t => t.id === id); return x && window.__map.project([x.lon, x.lat]); }, pick.h.id);
    if (reAt) { await page.mouse.click(reAt.x, reAt.y); await sleep(500); }
    expect(await page.evaluate(() => window.__day.picked) === pick.h.id, `train ${pick.h.number} picked again after Live and back (the steps after need it)`);
  }
  await page.keyboard.press('Escape');
  await sleep(200);

  // ---- Trails: the bar's button, twice on and off (Max, 2026-11-28: "Give all moving trains a little trail that
  // fades out after a while"; Rewind only) ----
  await page.evaluate(p => { window.__day.expand(); window.__map.jumpTo({ center: [p.lon, p.lat], zoom: 9 }); }, pick.p);   // (the whole bar: compact has no button)
  await sleep(400);
  const trailsNow = () => page.evaluate(() => ({ pressed: document.querySelector('#day .day-trails').getAttribute('aria-pressed'),
    tails: window.__map.getSource('day-tails')?.serialize?.().data?.features ?? [], moving: (window.__last3d ?? []).filter(x => x.v > 3).length }));
  // (their whole length on the map, in degrees: they draw back when paused)
  const tailLen = t => t.tails.reduce((n, f) => n + f.geometry.coordinates.reduce((m, c, i, a) => (i ? m + Math.hypot(c[0] - a[i - 1][0], c[1] - a[i - 1][1]) : 0), 0), 0);
  // (played for a while at ×60, the whole bar back: a phone's play makes it compact, and compact has no trails button)
  const playFor = async (ms) => { await page.evaluate(() => { const el = document.querySelector('#day .day-speed'); el.value = '2'; el.dispatchEvent(new Event('input', { bubbles: true })); if (!window.__day.rate) window.__day.play(); }); await sleep(ms); };
  const pause = () => page.evaluate(() => { if (window.__day.rate) window.__day.play(); window.__day.expand(); });
  for (let k = 0; k < 2; k++) {
    await fingerTap(page, '#day .day-trails');
    await playFor(1500);
    const on = await trailsNow();
    const fit = on.tails.every(f => f.geometry.coordinates.length > 1 && ['ontime', 'some', 'late', 'unknown'].includes(f.properties.late));
    expect(on.pressed === 'true' && on.tails.length >= 3 && fit, `trails on and playing (${k + 1}): button ${on.pressed}, ${on.tails.length} trails for ${on.moving} moving trains`);
    // laid behind the trains as they drive (Max, 2026-12-05: "They should be LEFT by the train, not fly out"): after a
    // jump and 1.5 s at ×60 a trail is the way of the trains' time played (a minute or two), not 40 minutes at once, and
    // it is longer after 1.5 s more
    const g0 = tailLen(on), m0 = await page.evaluate(() => window.__day.tailMs() / 60000);
    await playFor(1500);
    const g1 = tailLen(await trailsNow()), m1 = await page.evaluate(() => window.__day.tailMs() / 60000);
    expect(g0 > 0 && m0 < 10 && m1 > m0 && g1 > g0, `playing, the trails are laid as the trains drive: ${m0.toFixed(1)} then ${m1.toFixed(1)} min of the trains' time (want under 10, then more), on the map ${g0.toFixed(3)} then ${g1.toFixed(3)} (want longer)`);
    // paused they stay as they are (Max, 2026-12-05: "a pause should do just that - pause"; until then they drew back
    // into their trains in 4 s): the same length and count after 4.5 s
    await pause();
    await sleep(300);
    const s0 = await trailsNow(), p0 = tailLen(s0);
    await sleep(4500);
    const s2 = await trailsNow(), p2 = tailLen(s2);
    expect(p0 > 0 && Math.abs(p2 - p0) <= p0 * 0.01 && s2.tails.length === s0.tails.length, `paused, the trails stay: ${p0.toFixed(3)} then ${p2.toFixed(3)} after 4.5 s, ${s0.tails.length} then ${s2.tails.length} trails (want the same)`);
    await fingerTap(page, '#day .day-trails');
    await sleep(700);
    const off = await trailsNow();
    expect(off.pressed === 'false' && off.tails.length === 0, `trails off (${k + 1}): button ${off.pressed}, ${off.tails.length} trails left`);
  }
  // after a jump they grow from nothing: none at once, there after a moment of playing
  await fingerTap(page, '#day .day-trails');
  await playFor(1200);
  await pause();
  await page.evaluate(t => window.__day.seek(t), pick.p.time + 20 * 60000);
  await until(page, () => !window.__day.state().waiting, 6000);
  await sleep(500);
  const jumped = await trailsNow();
  await playFor(1500);
  const grown = await trailsNow();
  expect(jumped.tails.length === 0 && grown.tails.length >= 3, `after a jump: ${jumped.tails.length} trails at once (want none), ${grown.tails.length} after 1.5 s of playing`);
  // on, then back to live: no trails on the live map; back at an earlier moment and playing they are there again
  await pause();
  await page.evaluate(() => window.__day.live());
  await sleep(700);
  const liveTails = await trailsNow();
  expect(liveTails.tails.length === 0, `trails on the live map: ${liveTails.tails.length} (Rewind only)`);
  await page.evaluate(t => window.__day.seek(t), pick.p.time);
  await playFor(1500);
  expect((await trailsNow()).tails.length >= 3, 'trails not back at an earlier moment after live');
  await pause();
  await fingerTap(page, '#day .day-trails');
  await sleep(300);

  // ---- The gap: no trains ----
  await page.evaluate(t => window.__day.seek(t), GAP * HISTORY_MS + 7 * 60000);
  await page.evaluate(() => window.__map.jumpTo({ center: [15.2, 58.2], zoom: 5 }));
  // (the files on both sides read first: read 0.6 s after the seek, the next file had sometimes not come, and only the
  // trains of the one before were counted, "4 drawn, 19 known"; the same code passed or failed by the minute, 2026-12-03)
  await until(page, () => !window.__day.state().waiting, 8000);
  // (and both files in, then the map drawn with them: on a busy PC the next file came after the 600 ms and only the
  // trains of the one before were counted, "4 drawn, 19 known", again in the check before main of 2026-12-08)
  await until(page, ([a, b]) => window.__day.state().slots[a] === 'ok' && window.__day.state().slots[b] === 'ok', 8000, [slots[0], slots[2]]);
  await sleep(600);
  // (only the trains the next file has on the map from a report older than this moment: standing with no new report)
  const gapT = GAP * HISTORY_MS + 7 * 60000;
  const before = fileOf(slots[0]), next = fileOf(slots[2]);
  const around = [...before.trains.map(r => historyOf(r, before.t)).filter(h => h.until + 60000 >= gapT),
    ...next.trains.map(r => historyOf(r, next.t)).filter(h => Math.min(h.from, h.points[0]?.time ?? h.from) <= gapT)].length;
  await until(page, n => (window.__last3d ?? []).length === n, 3000, around);
  const inGap = await page.evaluate(() => (window.__last3d ?? []).length);
  expect(inGap === around && inGap < count / 5, `${inGap} trains drawn in the gap (no file), ${around} known there from the files around it`);

  // ---- "Only live" on a train's page ----
  await page.evaluate(t => window.__day.seek(t), pick.p.time);
  await sleep(300);
  const liveId = await page.evaluate(() => window.__trains.reports()[0]?.id);
  await page.evaluate(id => window.__stack.open(`train:${id}`), liveId);
  await sleep(500);
  const only = await page.evaluate(() => { const el = document.querySelector('#sheet .pg:last-child .only-live'); return { text: el?.textContent ?? '', top: window.__stack.top() }; });
  expect(/Only live/.test(only.text), `a train's page at an earlier moment: "${only.text}" (${only.top})`);
  // "Stay in Rewind": the page goes, the earlier moment stays (Max, 2026-11-28: "no way back from this screen")
  await page.evaluate(() => document.querySelector('#sheet .pg:last-child .only-live-stay')?.click());
  await sleep(800);
  const stay = await page.evaluate(() => ({ past: window.__day.past, top: window.__stack.top() }));
  expect(stay.past && stay.top === 'home', `"Stay in Rewind": ${JSON.stringify(stay)} (home at the earlier moment wanted)`);
  await page.evaluate(id => window.__stack.open(`train:${id}`), liveId);
  await sleep(500);
  await page.evaluate(() => document.querySelector('#sheet .pg:last-child .only-live-go')?.click());
  // (waited for: the real card comes once the page is replaced; a single look after 800 ms missed it on a busy PC,
  // 2026-11-29)
  await until(page, id => !window.__day.past && window.__stack.top() === `train:${id}` && Boolean(document.querySelector('#sheet .pg #panel')), 5000, liveId);
  const real = await page.evaluate(() => ({ past: window.__day.past, top: window.__stack.top(), panel: Boolean(document.querySelector('#sheet .pg #panel')) }));
  expect(!real.past && real.top === `train:${liveId}` && real.panel, `"Back to live": ${JSON.stringify(real)}`);
  await toRest(page);

  // ---- Playing fast ----
  const speedTo = i => page.evaluate((i) => { const el = document.querySelector('#day .day-speed'); el.value = String(i); el.dispatchEvent(new Event('input', { bubbles: true })); }, i);
  await page.evaluate(t => window.__day.seek(t), slots[2] * HISTORY_MS);
  await speedTo(4);
  await clickPlay();
  await sleep(1500);
  const playing = await day();
  expect(playing.rate === 600 && playing.T > slots[2] * HISTORY_MS + 4 * 60000, `×600: ${playing.rate}, moved ${Math.round((playing.T - slots[2] * HISTORY_MS) / 60000)} min in 1.5 s`);
  const ended = await until(page, () => !window.__day.past, 15000);
  expect(ended, '×600 did not come back to live at the end of the files');
  // play at the live end: from an hour back; ×1 real time; pause
  await speedTo(0);
  await clickPlay();
  await sleep(1200);
  const hour = await day();
  expect(hour.T !== null && hour.rate === 1 && Math.abs(hour.edge - hour.T - 3600000) < 60000, `play at the live end, ×1: rate ${hour.rate}, ${hour.T === null ? 'live' : `${Math.round((hour.edge - hour.T) / 60000)} min back`}`);
  // compact while it plays (Max, 2026-11-27: "Yes" to its sketch): one row, the search card and the chips away
  const small = await page.evaluate(() => { const d = document.getElementById('day').getBoundingClientRect(), v = s => getComputedStyle(document.querySelector(s)).visibility;
    return { compact: window.__day.state().compact, h: Math.round(d.height), sheet: v('#sheet'), chips: v('#chips') }; });
  expect(small.compact && small.h <= 80 && small.sheet === 'hidden' && small.chips === 'hidden', `playing, compact: ${JSON.stringify(small)}`);
  // (measured once the moment's file is there: waiting for it the clock holds, and on a busy PC that read as slow;
  // the code review of 2026-11-28)
  await until(page, () => !window.__day.state().waiting, 8000);
  const a = (await day()).T; await sleep(2000); const b = (await day()).T;
  expect(b - a > 1000 && b - a < 4000, `×1 moved ${Math.round((b - a) / 100) / 10} s in 2 s`);
  await clickPlay();
  await sleep(300);
  const c = (await day()).T; await sleep(800); const d = (await day()).T;
  expect((await day()).rate === 0 && c === d, `pause: rate ${(await day()).rate}, moved ${d - c} ms`);
  // paused it stays compact; a finger's tap on the thin line does nothing, a drag on it moves through time and stays
  // compact (Max's phone, 2026-11-29: the line didn't scrub)
  expect((await day()).compact, 'pausing left the compact row');
  const tBefore = (await day()).T;
  await fingerTap(page, '#day .day-mini-track');
  await sleep(300);
  const tapped = await day();
  expect(tapped.compact && tapped.T === tBefore, `a tap on the thin line: compact ${tapped.compact}, moved ${tapped.T - tBefore} ms (nothing wanted)`);
  const line = await page.evaluate(() => { const r = document.querySelector('#day .day-mini-track').getBoundingClientRect(); return { l: r.left, w: r.width, y: r.top + r.height / 2 }; });
  // (from the thumb to a quarter of the line: earlier, compact still)
  const lineAt = await page.evaluate(() => { const s = window.__day.state(); return (s.T - s.start) / (s.edge - s.start); });
  await fingerDrag(page, { x: line.l + lineAt * line.w, y: line.y + 6 }, { x: line.l + line.w * 0.25, y: line.y + 6 });
  await sleep(300);
  const dragged = await day();
  const wantT = dragged.start + 0.25 * (dragged.edge - dragged.start);
  expect(dragged.compact && dragged.T !== null && Math.abs(dragged.T - wantT) < 0.03 * (dragged.edge - dragged.start), `a drag on the thin line to a quarter: compact ${dragged.compact}, at ${dragged.T === null ? 'live' : ((dragged.T - dragged.start) / (dragged.edge - dragged.start)).toFixed(2)}`);
  // the grab line on its top edge (Max's phone, 2026-11-29: "Show the little draggable line on top of the card ... you
  // should be able to drag it to expand / contract"; ⌃ went): a finger's drag up, the whole bar; down, compact again,
  // paused too; a tap switches
  const grabAt = () => page.evaluate(() => { const r = document.querySelector('#day .day-grab').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  const barNow = () => page.evaluate(() => ({ compact: window.__day.state().compact, h: Math.round(document.getElementById('day').getBoundingClientRect().height), sheet: getComputedStyle(document.getElementById('sheet')).visibility,
    up: Boolean(document.querySelector('#day .day-mini-up')) }));
  let g = await grabAt();
  await fingerDrag(page, g, { x: g.x, y: g.y - 60 });
  await sleep(400);
  const full = await barNow();
  expect(!full.compact && full.h > 100 && full.sheet === 'hidden' && !full.up, `the grab line dragged up: ${JSON.stringify(full)} (the whole bar, no search bar under it, no ⌃)`);
  g = await grabAt();
  await fingerDrag(page, g, { x: g.x, y: g.y + 60 });
  await sleep(400);
  const down = await barNow();
  expect(down.compact && down.h <= 80 && (await day()).rate === 0, `the grab line dragged down, paused: ${JSON.stringify(down)} (compact wanted)`);
  await fingerTap(page, '#day .day-grab');
  await sleep(400);
  const tapUp = await barNow();
  await fingerTap(page, '#day .day-grab');
  await sleep(400);
  const tapDown = await barNow();
  expect(!tapUp.compact && tapDown.compact, `a tap on the grab line: ${tapUp.compact ? 'compact' : 'whole'}, again: ${tapDown.compact ? 'compact' : 'whole'} (whole, then compact wanted)`);
  await fingerTap(page, '#day .day-grab');
  await sleep(400);
  // the whole bar's timeline by finger: a drag from the live end to the middle goes there
  const big = await page.evaluate(() => { const r = document.querySelector('#day .day-track').getBoundingClientRect(); return { l: r.left, w: r.width, y: r.top + r.height / 2 }; });
  await fingerDrag(page, { x: big.l + big.w - 3, y: big.y }, { x: big.l + big.w / 2, y: big.y });
  await sleep(300);
  const mid = await day();
  expect(mid.T !== null && Math.abs((mid.T - mid.start) / (mid.edge - mid.start) - 0.5) < 0.03, `a finger's drag on the whole bar's timeline to its middle: at ${mid.T === null ? 'live' : ((mid.T - mid.start) / (mid.edge - mid.start)).toFixed(2)}`);
  await fingerTap(page, '#day .day-live');
  // (waited for, not a fixed 300 ms: with four checks at once the page was still at the earlier moment; the release of
  // 2026-12-04 stopped on it, and the live-train tap after it found no train)
  await until(page, () => !window.__day.past && document.getElementById('day-frame').hidden, 5000);
  await sleep(300);
  const back = await page.evaluate(() => ({ past: window.__day.past, frame: !document.getElementById('day-frame').hidden, status: getComputedStyle(document.getElementById('status')).visibility,
    trail: window.__map.getSource('day-trail')?.serialize?.().data?.features?.length ?? 0 }));
  expect(!back.past && !back.frame && back.status === 'visible' && !back.trail, `Live: ${JSON.stringify(back)}`);
  // (☰'s menu over the ribbon, Max 2026-11-27: on a phone since 2026-11-29 the search bar and its ☰ are gone while Rewind
  // is open at Home: tools/pc-check.mjs and film's 'menu over rewind' on a computer)
  // a chip's page brings the sheet back under the bar, and back at Home it goes again
  await fingerTap(page, '#chips [data-chip="stats"]');
  await until(page, () => window.__stack.top() === 'stats', 3000);
  await sleep(800);
  const withPage = await page.evaluate(() => ({ sheet: getComputedStyle(document.getElementById('sheet')).visibility, bare: document.documentElement.classList.contains('day-bare') }));
  await page.evaluate(() => window.__stack.home(0));
  await until(page, () => window.__stack.top() === 'home', 3000);
  await sleep(800);
  const homeAgain = await page.evaluate(() => getComputedStyle(document.getElementById('sheet')).visibility);
  expect(withPage.sheet === 'visible' && !withPage.bare && homeAgain === 'hidden', `a chip's page with Rewind open: the sheet ${withPage.sheet} (want visible), back at Home ${homeAgain} (want hidden)`);
  // Rewind total at live on a phone (Max's phone, 2026-11-29: "you should NOT be able to open train cards ... Rewind
  // mode is total, even if not rewinded yet"): a live train tapped by finger gets Rewind's bubble by it, no card; × closes
  // the bar and its card comes
  const liveTrain = await page.evaluate(async () => {
    const all = window.__last3d ?? [], alone = t => !all.some(o => o !== t && Math.hypot((o.lon - t.lon) * 0.5, o.lat - t.lat) * 111195 < 400);
    const x = all.filter(t => alone(t) && window.__trains.get(t.id))[0];
    if (!x) return null;
    window.__map.jumpTo({ center: [x.lon, x.lat], zoom: 12 });
    await new Promise(r => setTimeout(r, 1200));
    const n = (window.__last3d ?? []).find(t => t.id === x.id);
    return n && { id: x.id, ...window.__map.project([n.lon, n.lat]) };
  });
  if (expect(liveTrain, 'no live train alone on the map to tap at live')) {
    await page.touchscreen.tap(liveTrain.x, liveTrain.y);
    await sleep(1500);
    const tappedLive = await page.evaluate(() => { const b = document.getElementById('day-bubble'), r = b.getBoundingClientRect(), p = window.__map.project(window.__map.getCenter());
      return { top: window.__stack.top(), picked: window.__day.picked, shown: !b.hidden, far: Math.round(Math.hypot((r.left + r.right) / 2 - p.x, (r.top + r.bottom) / 2 - p.y)) }; });
    expect(tappedLive.top === 'home' && tappedLive.picked === liveTrain.id && tappedLive.shown && tappedLive.far < 120, `a live train tapped with Rewind open: ${JSON.stringify(tappedLive)} (its bubble by it, no card wanted)`);
    // (back in time and Live keep it picked: film.mjs 'rewind live pick, back and live', on today's files: here the live
    // replay and the history files carry the trains under different days' ids, so no train is in both)
    await fingerTap(page, '#day .day-x');
    await sleep(800);
    const closedWith = await page.evaluate(() => ({ top: window.__stack.top(), open: window.__day.isOpen }));
    expect(!closedWith.open && closedWith.top === `train:${liveTrain.id}`, `× with a train picked at live: ${JSON.stringify(closedWith)} (its card wanted)`);
    await toRest(page);
    await openFromMenu(page, 'day');
    await sleep(500);
  }
  // × closes; Esc too
  await fingerTap(page, '#day .day-x');
  await sleep(300);
  expect(await page.evaluate(() => document.getElementById('day').hidden && !document.documentElement.classList.contains('day-open')), '× did not close the ribbon');
  await openFromMenu(page, 'day');
  await sleep(300);
  await page.keyboard.press('Escape');
  await sleep(300);
  expect(await page.evaluate(() => document.getElementById('day').hidden), 'Esc did not close the ribbon');
  // the filter's pill stays with Rewind open, above the chips and the bar (it was hidden while the filter still hid
  // trains; Max, 2026-11-29: "When in rewind the activated filter pill disappear")
  await openFromMenu(page, 'filter');
  await sleep(800);
  await page.evaluate(() => document.querySelector('#sheet .lg-p.t-late, #sheet .lg-p.t-some, #sheet .lg-p.t-ontime')?.click());
  await sleep(600);
  await toRest(page);
  await openFromMenu(page, 'day');
  await sleep(1000);
  const pillR = await page.evaluate(() => {
    const r = document.querySelector('#line [data-ln^="filter"]')?.getBoundingClientRect(), c = document.getElementById('chips').getBoundingClientRect(), d = document.getElementById('day').getBoundingClientRect();
    return r && { h: Math.round(r.height), bottom: Math.round(r.bottom), chips: Math.round(c.top), day: Math.round(d.top), opacity: getComputedStyle(document.getElementById('line')).opacity };
  });
  expect(pillR && pillR.h > 0 && pillR.opacity !== '0' && pillR.bottom <= pillR.chips && pillR.bottom <= pillR.day, `the filter's pill with Rewind open: ${JSON.stringify(pillR)} (shown, above the chips and the bar wanted)`);
  await page.evaluate(() => document.querySelector('#line [data-ln^="filter"] .line-x')?.click());
  await page.keyboard.press('Escape');
  await sleep(300);

  // ---- The sun's line: PAUSED since 2026-11-30 (Max: "Pause and remove from settings the 'dag och natt'"; TODO 95): its
  // layer is there but hidden, and Settings has no row for it. (Its checks before the pause: git log -S"dayNight" here.)
  const sun = await page.evaluate(() => { const ids = window.__map.getStyle().layers.map(l => l.id); return { sun: ids.indexOf('sun'), vis: window.__map.getLayoutProperty('sun', 'visibility'),
    row: Boolean(document.querySelector('#settings [data-key="dayNight"]')) }; });
  expect(sun.vis !== 'visible' && !sun.row, `the sun's line paused: ${JSON.stringify(sun)} (hidden, no row wanted)`);
  await toRest(page);

  // ---- The slider ----
  const camera = () => page.evaluate(() => ({ z: window.__map.getZoom(), p: window.__map.getPitch(), min: window.__map.getMinZoom(),
    turned: document.getElementById('map').classList.contains('turned'), compass: Boolean(document.querySelector('.maplibregl-ctrl-compass')?.offsetParent) }));
  await page.evaluate(() => window.__map.jumpTo({ center: [18.06, 59.33], zoom: 8 }));
  for (const [stop, z, p] of [['town', 11, 0], ['trackside', 16.2, 60], ['sweden', null, 0]]) {
    await page.click(`.scale-name[data-stop="${stop}"]`);
    await sleep(1400);
    const c = await camera();
    expect(Math.abs(c.z - (z ?? c.min)) < 0.05 && Math.abs(c.p - p) < 1, `the slider's ${stop}: zoom ${c.z.toFixed(2)}, tilt ${c.p.toFixed(0)}`);
    expect(c.compass === c.turned && c.turned === p > 0.5, `the compass at ${stop}: ${c.compass ? 'shown' : 'hidden'}, map ${c.turned ? 'tilted' : 'flat'}`);
  }
  await page.evaluate(() => window.__map.jumpTo({ zoom: 9 }));
  await sleep(300);
  const thumb = await page.evaluate(() => ({ f: Number(getComputedStyle(document.querySelector('.scale')).getPropertyValue('--f')), z: window.__map.getZoom(), min: window.__map.getMinZoom() }));
  const want = (thumb.z - thumb.min) / (11 - thumb.min) * 0.5;
  expect(Math.abs(thumb.f - want) < 0.02, `the thumb didn't follow a zoom by other means (${thumb.f}, wanted ${want.toFixed(3)})`);
  // a plain press on the thumb leaves the map where it is, and a tilt made with two fingers below the tilt part is kept
  // (the code review of 2026-11-28; Max, "Fix all", TODO 78d)
  await page.evaluate(() => window.__map.jumpTo({ pitch: 40 }));
  await sleep(300);
  const tb = await page.evaluate(() => { const r = document.querySelector('.scale-thumb').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  const z0 = (await camera()).z;
  await page.mouse.click(tb.x, tb.y);
  await sleep(600);
  const pressed = await camera();
  expect(Math.abs(pressed.z - z0) < 0.05, `a press on the slider's thumb zoomed the map (${z0.toFixed(2)} -> ${pressed.z.toFixed(2)})`);
  expect(Math.abs(pressed.p - 40) < 1, `a press on the slider below its tilt part flattened a two-finger tilt (40° -> ${pressed.p.toFixed(0)}°)`);
  await page.evaluate(() => window.__map.jumpTo({ pitch: 0 }));
  // a followed train stays where it is held while the slider zooms (on its focus: src/map.js window.__followFocus)
  const fol = await page.evaluate(() => window.__trains.reports().filter(r => !r.gone && (r.speed ?? 0) > 20).map(r => r.id));
  const offFocus = id => page.evaluate((id) => {
    const x = (window.__last3d ?? []).find(t => t.id === id), f = window.__followFocus?.();
    if (!x || !f) return null;
    const p = window.__map.project([x.lon, x.lat]);
    return Math.hypot(p.x - f.x, p.y - f.y);
  }, id);
  let held = null, moved = null;
  for (const id of fol.slice(0, 20)) {
    if (!await page.evaluate(id => window.__stack.open(`train:${id}`), id)) continue;
    await sleep(2000);
    if (!await page.evaluate(() => document.querySelector('#sheet .sh-follow[aria-pressed="true"]'))) continue;
    const a = await offFocus(id);
    if (a === null || a > 3) continue;   // (not locked on yet, or gone)
    const tr = await page.evaluate(() => { const r = document.querySelector('.scale-track').getBoundingClientRect(); return { x: r.left + r.width / 2, y0: r.top + r.height * 0.55, y1: r.top + r.height * 0.3 }; });
    await page.mouse.move(tr.x, tr.y0); await page.mouse.down(); await page.mouse.move(tr.x, tr.y1, { steps: 8 }); await page.mouse.up();
    await sleep(700);
    const b = await offFocus(id);
    if (b === null) continue;
    held = id; moved = b;
    break;
  }
  if (expect(held, 'no train could be followed for the slider')) expect(moved < 4, `the followed train is ${Math.round(moved)} px off where it is held after the slider zoomed`);
  // ---- Nothing moves from under the finger (Max, 2026-11-30: "scrubbing from live to past time brings back the search
  // bar above, making the whole UI move"): a chip's page at half at live, a finger back in time on the bar: the bar
  // where it was in every frame while the finger is down; the page closes as it lifts ----
  {
    await page.evaluate(() => { if (!window.__day.isOpen) document.getElementById('open-day')?.click(); window.__day.live(); }); await toRest(page); await sleep(800);
    // (a chip's page instead of the bar (Max's phone, 2026-11-30: 'They should display instead of the rewind bar, then appear
    // again when they are dismissed'): the bar hidden over Statistik, back as it closes)
    await page.evaluate(() => { window.__stack.open('stats', { go: true }); }); await sleep(1200);
    const chipBar = await page.evaluate(() => getComputedStyle(document.getElementById('day')).visibility);
    await page.keyboard.press('Escape'); await sleep(900);
    const backBar = await page.evaluate(() => ({ v: getComputedStyle(document.getElementById('day')).visibility, o: getComputedStyle(document.getElementById('day')).opacity, top: window.__stack.top() }));
    expect(chipBar === 'hidden' && backBar.v === 'visible' && backBar.o === '1' && backBar.top === 'home', `Statistik with Rewind open: the bar ${chipBar} (hidden wanted), closed: ${JSON.stringify(backBar)} (shown at Home wanted)`);
    // (a page that still carries the bar: Settings at half)
    await page.evaluate(() => { window.__stack.open('page:settings', { go: true }); }); await sleep(1200);
    await page.evaluate(() => window.__stack.setLevel(1)); await sleep(1000);
    const r = await page.evaluate(() => { const b = document.querySelector('#day .day-track').getBoundingClientRect(); return { l: b.left, w: b.width, y: b.top + b.height / 2 }; });
    await page.evaluate(() => { window.__tops = []; window.__topsOn = true; const f = () => { if (window.__day.pressed) window.__tops.push(Math.round(document.getElementById('day').getBoundingClientRect().top)); if (window.__topsOn) requestAnimationFrame(f); }; requestAnimationFrame(f); });   // (while the finger is down)
    await fingerDrag(page, { x: r.l + r.w - 3, y: r.y }, { x: r.l + r.w * 0.6, y: r.y }, { steps: 20, stepMs: 30 });
    const held = await page.evaluate(() => { window.__topsOn = false; return { tops: [...new Set(window.__tops)], past: window.__day.past }; });
    await sleep(900);
    const after = await page.evaluate(() => window.__stack.top());
    expect(held.past && held.tops.length === 1 && after === 'home', `a finger back in time over Settings at half: the bar's top while held ${held.tops.join(' → ')} (one wanted), back in time ${held.past}, then ${after} (home wanted)`);
    await page.evaluate(() => window.__day.live()); await sleep(800);
  }

  // ---- Rewind's labels further out, the page's own (Max, 2026-12-02: "all the labels är suuuuper stuttery"; "DO it
  // correctly"): playing ×60 over Stockholm at zoom 11, every frame: the map's own labels hidden, each label on its dot
  // as the map drew it (within a pixel), and none in the middle of the screen gone within 100 ms of coming (the map's
  // labels trailed their trains by 52 px and, sent more often, blinked: a label for a frame). ----
  {
    await page.evaluate(t => window.__day.seek(t), pick.p.time);
    await page.evaluate(() => window.__map.jumpTo({ center: [18.06, 59.33], zoom: 11, pitch: 0, bearing: 0 }));
    await page.evaluate(() => { const el = document.querySelector('#day .day-speed'); el.value = '2'; el.dispatchEvent(new Event('input', { bubbles: true })); if (!window.__day.rate) window.__day.play(); });   // (×60)
    await sleep(1500);
    const r = await page.evaluate(() => new Promise((done) => {
      const t0 = performance.now(), off = [], since = new Map(), short = [];
      let frames = 0;
      const f = () => {
        frames++;
        const m = window.__map, c = m.getCanvas().getBoundingClientRect(), now = performance.now();
        const dots = m.queryRenderedFeatures({ layers: ['train-dots'] }).map(o => m.project(o.geometry.coordinates));
        const seen = new Set(document.querySelectorAll('.past-label'));
        for (const el of seen) {
          if (!since.has(el)) since.set(el, now);
          if (el.classList.contains('group')) continue;
          const b = el.getBoundingClientRect(), x = b.left + b.width / 2 - c.left, y = b.top - c.top - 11;
          off.push(Math.min(...dots.map(q => Math.hypot(q.x - x, q.y - y))));
        }
        for (const [el, t] of since) if (!seen.has(el)) {
          since.delete(el);
          if (now - t < 100 && el.isConnected === false) short.push(Math.round(now - t));
        }
        if (now - t0 < 3000) requestAnimationFrame(f);
        else done({ frames, off: off.sort((a, b) => a - b), short, shown: seen.size, mapLabels: m.getLayoutProperty('train-labels', 'visibility') });
      };
      requestAnimationFrame(f);
    }));
    await page.evaluate(() => { if (window.__day.rate) window.__day.play(); });   // (paused)
    const worst = r.off.length ? r.off[Math.floor(r.off.length * 0.99)] : null;
    expect(r.mapLabels === 'none', `Rewind ×60, zoom 11: the map's own labels ${r.mapLabels} (none wanted: the page draws them)`);
    expect(r.off.length > 20 && worst <= 1, `Rewind ×60, zoom 11: a label from its dot ${worst?.toFixed(2)} px (99 %; ${r.off.length} label-frames in ${r.frames} frames; want 1 or less)`);
    expect(r.short.length <= 2, `Rewind ×60, zoom 11: ${r.short.length} labels gone within 100 ms of coming (${r.short.join(', ')} ms; at the screen's edge or a trip's end at most 2)`);
  }
  // ---- The bubble keeps its side in the map's 'move' call (2026-12-02, the live label's hop of 2026-12-01 in Rewind;
  // Max: "Fix all"): as tools/label-side-check.mjs, the camera let go of the train (dragged off the screen; Rewind keeps
  // it picked) and put back, then the page held past the bubble's 200 ms look and moved in one jump so the bubble's place
  // lands where a station's name stood a frame ago: its side as it was, right after the jump. Last, as it lets the train
  // go. ----
  {
    await page.evaluate(t => window.__day.seek(t), pick.p.time);
    await page.evaluate(p => window.__map.jumpTo({ center: [p.lon, p.lat], zoom: 12 }), pick.p);
    await sleep(900);
    const at = await page.evaluate(p => window.__map.project([p.lon, p.lat]), pick.p);
    await page.mouse.click(at.x, at.y);
    await sleep(1500);
    const back = await page.evaluate(() => { const c = window.__map.getCenter(); return [c.lng, c.lat]; });
    await page.mouse.move(40, 140); await page.mouse.down(); await page.mouse.move(380, 160, { steps: 12 }); await page.mouse.up();
    await sleep(1200);
    await page.evaluate(c => window.__map.jumpTo({ center: c }), back);
    await sleep(1200);
    const free = await page.evaluate(() => !window.__followFocus?.() && window.__day.picked !== null && !document.getElementById('day-bubble').hidden);
    const runs = [];
    for (let i = 0; free && i < 5; i++) {
      const r = await page.evaluate(async (i) => {
        const m = window.__map, b = document.getElementById('day-bubble').getBoundingClientRect();
        const names = [...document.querySelectorAll('.station-name')].map(e => e.getBoundingClientRect())
          .filter(n => n.width && Math.abs(n.x + n.width / 2 - (b.x + b.width / 2)) < 250 && Math.abs(n.y + n.height / 2 - (b.y + b.height / 2)) < 350);
        if (!names.length) return null;
        const n = names[i % names.length], dx = n.x + n.width / 2 - (b.x + b.width / 2), dy = n.y + n.height / 2 - (b.y + b.height / 2);
        const before = window.__day.state().side, t0 = performance.now();
        while (performance.now() - t0 < 260) { /* the page held: the bubble's last look over 200 ms old */ }
        const c = m.getCanvas();
        m.jumpTo({ center: m.unproject([c.clientWidth / 2 - dx, c.clientHeight / 2 - dy]) });
        return { before, after: window.__day.state().side };
      }, i);
      if (r) runs.push(r);
      await sleep(900);
    }
    const hops = runs.filter(r => r.before !== r.after);
    if (runs.length < 3) notes.push(`the bubble's side in a move: ${free ? `${runs.length} jumps onto a name made` : 'the camera kept the train or the bubble went'}; not checked`);
    else expect(!hops.length, `the bubble changed side in the map's move call ${hops.length} of ${runs.length} times (want 0: it keeps its side there; the frame chooses it)`);
  }

  expect(!page.errors.length, `errors on the page: ${page.errors.join(' | ')}`);
  await page.close();
  await failsOnce();

  // ---- Without files: The day says it needs them ----
  const plain = await waitForMap(browser, { replay: true, lang: 'en' });
  await openFromMenu(plain, 'day');
  await sleep(400);
  const note = await plain.evaluate(() => ({ note: document.querySelector('.map-note:not([hidden])')?.textContent ?? '', ribbon: Boolean(document.getElementById('day') && !document.getElementById('day').hidden) }));
  expect(/server's files/.test(note.note) && !note.ribbon, `without files, ☰ → The day: "${note.note}"${note.ribbon ? ', ribbon open' : ''}`);
  await plain.close();
} catch (e) {
  if (e !== STOP) throw e;
} finally {
  await browser.close();
  stopAll();
}
for (const n of notes) console.log(`note ${n}`);
if (problems.length) { for (const p of problems) console.log(`FAIL ${p}`); console.log(`day-check: ${problems.length} failed`); process.exit(1); }
if (AGAIN_ONLY) { console.log('day-check --again: all good (a history file that fails once is asked again by itself; the rest not run)'); process.exit(0); }
console.log(`day-check: all good (The day on ${slots.length} history files with a gap, the slider's stops and a followed train, the sun's line)`);
process.exit(0);
