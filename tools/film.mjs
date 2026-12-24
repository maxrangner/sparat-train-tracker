// Films of the page's moves, to look at before anything goes to Max (2026-11-26, Max: "I can't go around hunting all
// these discrepancies manually after every change"): each scene's every painted frame (the browser's screencast), laid
// out numbered on one picture per scene, its name burned in. The numbers the tests read miss what only shows on screen
// (a corner showing through, rows sliding under the search box); a film shows it. Every change to a move or a look:
// the scenes it touches, both sizes, looked at frame by frame.
//   node tools/film.mjs [--only <name part>] [--size phone|pc] [--slow 4] [--live | --files <address> | --replay <name>] [--out <folder>]   (with npm run dev; PAGE= for another port)
//   (--replay 2026-11-28T08-16-23-004Z-handover: the number change's scene, on its own short replay made by
//   tools/handover-fixture.mjs; it waits about four minutes for the change)
//   (--replay 2026-11-28T08-16-23-004Z-detour: the way not known's scenes, on the replay made by tools/detour-fixture.mjs)
//   (--live: today's trains instead of the replay; Störningar's scenes need it. --files /fetcher/: the fetcher's files,
//   a fetcher on this PC with --serve 8097 behind the dev page's /fetcher/ (vite.config.js); Rewind's scenes need them)
// Pictures: shots/film/<size> <scene>.png (not in git). The scenes: SCENES below; add one for each new move.
import { mkdirSync } from 'node:fs';
import { launch, sleep, PHONE, CARD_HOUR, address } from './lib/browser.mjs';
import { toRest, until, openMenu, openChip, openFromMenu, openTrainByNumber, openSearch, typeSearch, fingerTap, fingerDrag } from './lib/screen.mjs';

const args = process.argv.slice(2), opt = k => (args.includes(k) ? args[args.indexOf(k) + 1] : null);
const ONLY = opt('--only'), OUT = opt('--out') ?? 'shots/film', SLOW = Number(opt('--slow') ?? 1), FILES = opt('--files'), REPLAY = opt('--replay');
// --part 0.75-1: a phone's frames only from 75 % of their height to the bottom, twice as large, three a row (a close-up of
// an edge: the sheet's, a bar's; 2026-11-29)
const PART = opt('--part')?.split('-').map(Number) ?? null;
// A fixture's own scenes run only on it, and only they there (scene.only: its name's ending)
const FIXTURE = ['-handover', '-detour'].find(x => REPLAY?.endsWith(x)) ?? null;   // --slow 4: the CPU four times slower (a slow phone)
const SIZES = { phone: PHONE, pc: { width: 1400, height: 900, deviceScaleFactor: 1 } };
mkdirSync(OUT, { recursive: true });

// A point on the map's empty ground (no train, station or name within 20 px), away from the sheet
const emptyMap = p => p.evaluate(() => {
  const s = document.getElementById('sheet').getBoundingClientRect();
  for (const [x, y] of [[innerWidth - 160, 140], [innerWidth - 260, 220], [innerWidth / 2, 120], [innerWidth - 120, s.top - 60]]) {
    if (x > s.left && x < s.right && y > s.top && y < s.bottom) continue;
    const pageWords = [...document.querySelectorAll('.station-name, .past-label, .near-label')].some((e) => { const r = e.getBoundingClientRect(); return r.right > x - 20 && r.left < x + 20 && r.bottom > y - 20 && r.top < y + 20; });   // (the page's names and labels, 2026-12-02)
    if (!pageWords && document.elementFromPoint(x, y)?.tagName === 'CANVAS' && !window.__map.queryRenderedFeatures([[x - 20, y - 20], [x + 20, y + 20]]).some(f => f.layer.type === 'symbol' || /train|station/.test(f.layer.id))) return { x, y };
  }
  return null;
});
// A drop that belongs to an "N trains" label, on the map's free part: its screen point and the group's size, or null
// (the page's own labels further out, .past-label.group: the drop nearest the label's top, within 30 px)
const groupDrop = p => p.evaluate(() => {
  const map = window.__map, drops = window.__dots.features().map(f => map.project(f.geometry.coordinates));
  for (const el of document.querySelectorAll('.past-label.group')) {
    const r = el.getBoundingClientRect(), top = { x: (r.left + r.right) / 2, y: r.top };
    const q = drops.map(d => ({ d, far: Math.hypot(d.x - top.x, d.y - top.y) })).filter(o => o.far < 30).sort((a, b) => a.far - b.far)[0]?.d;
    if (q && q.y > 120 && q.y < innerHeight - 200 && q.x > 30 && q.x < innerWidth - 60 && document.elementFromPoint(q.x, q.y)?.tagName === 'CANVAS') return { x: q.x, y: q.y, n: el.textContent.trim() };
  }
  return null;
});
// 2021 searched, its row there to tap (the way not known's scenes: the opening alone is filmed)
const searched2021 = async (p) => {
  await toRest(p); await openSearch(p); await typeSearch(p, '2021');
  await until(p, () => Boolean(document.querySelector('#search-results [data-go^="train:"]')) && !document.querySelector('#search-results .state.loading'), 8000);
  await sleep(600);
};
const clickMap = async (p) => { const q = await emptyMap(p); if (q) await p.mouse.click(q.x, q.y); };
const station = p => p.evaluate(() => window.__stack.open('station:Cst', { go: true, fromMap: true }));
// A train's card at full with its status box (Läget), its messages open or shut: the first train in view that has one
async function trainWithStatus(p, open) {
  const nums = await p.evaluate(() => [...new Set(window.__map.queryRenderedFeatures({ layers: ['train-dots'] }).map(f => String(window.__trains.get(f.properties.id)?.number ?? '')).filter(Boolean))].slice(0, 30));   // (30: few trains have a status, and the order the drops are listed in decides which come first; 10 found none on 2026-12-02)
  for (const n of nums) {
    await toRest(p);
    if (!(await openTrainByNumber(p, n))) continue;
    await p.evaluate(() => window.__stack.setLevel(2)); await sleep(1200 * SLOW);
    if (!(await p.evaluate(() => Boolean(document.querySelector('#panel .tv-toggle'))))) continue;
    const isOpen = await p.evaluate(() => document.querySelector('#panel .tv-toggle').getAttribute('aria-expanded') === 'true');
    if (isOpen !== open) { await p.evaluate(() => document.querySelector('#panel .tv-toggle').click()); await sleep(1000 * SLOW); }
    return true;
  }
  return false;
}

// A train's card well into its trip (its place below the shown edge at full: More then glides down to it, Max, 2026-11-28):
// the train in view with the most stops behind it
async function trainMidTrip(p) {
  // (from the train list, not the map's dots: close in the trains are 3D models, no dots to ask)
  const nums = await p.evaluate(() => [...new Set(window.__trains.reports().map(x => String(x?.number ?? '')).filter(Boolean))].slice(0, 12));
  let best = null;
  for (const n of nums) {
    await toRest(p);
    if (!(await openTrainByNumber(p, n))) continue;
    await sleep(800 * SLOW);
    const behind = await p.evaluate(() => { const rows = [...document.querySelectorAll('#panel .tl-row, #panel .tl-now')], i = rows.findIndex(r => r.matches('.tl-now, .next')); return i; });
    if (!best || behind > best.behind) best = { n, behind };
    if (behind >= 8) return true;
  }
  if (!best) return false;
  await toRest(p);
  return openTrainByNumber(p, best.n);
}

// Rewind (☰ → Rewind; Max, 2026-11-27): open, at an earlier moment (30 min back, paused), a train picked there
const dayOpen = async (p) => {
  await toRest(p);
  if (await p.evaluate(() => window.__day?.isOpen)) return;
  await openMenu(p); await p.click('#open-day');
  // (the day's overview there, or a slot read: an older fetcher without one)
  await until(p, () => Boolean(window.__day?.state().overview?.length) || Object.values(window.__day?.state().slots ?? {}).some(v => v === 'ok'), 20000); await sleep(800);
};
const dayBack = async (p) => { await dayOpen(p); await p.evaluate(() => { const s = window.__day.state(); window.__day.seek(s.edge - 30 * 60000); }); await until(p, () => !window.__day.state().waiting, 8000); await sleep(800); };
// (a moving train near the middle, alone, that is still on the live map, the map at zoom 12 (or z) over it; its screen point)
const dayTrain = (p, z = 12) => p.evaluate(async (z) => {
  const s = document.getElementById('sheet').getBoundingClientRect(), mid = { x: innerWidth > 600 ? (s.right + innerWidth) / 2 : innerWidth / 2, y: innerWidth > 600 ? innerHeight / 2 : s.top / 2 };
  // (alone: no other train within 400 m, so a tap picks it rather than a group)
  const all = window.__last3d ?? [], alone = t => !all.some(o => o !== t && Math.hypot((o.lon - t.lon) * 0.5, o.lat - t.lat) * 111195 < 400);
  // (one still on the live map first, for "live with a train"; else any: a replay's live trains may carry other days)
  const pool = all.filter(t => (t.speed ?? 0) > 30 && alone(t)), onLive = pool.filter(t => window.__trains.get(t.id));
  const x = (onLive.length ? onLive : pool).map(t => ({ t, p: window.__map.project([t.lon, t.lat]) }))
    .sort((a, b) => Math.hypot(a.p.x - mid.x, a.p.y - mid.y) - Math.hypot(b.p.x - mid.x, b.p.y - mid.y))[0]?.t;
  if (!x) return null;
  window.__map.jumpTo({ center: [x.lon, x.lat], zoom: z });
  await new Promise(r => setTimeout(r, 900));
  const now = (window.__last3d ?? []).find(t => t.id === x.id);
  return now && { id: x.id, ...window.__map.project([now.lon, now.lat]) };
}, z);
// (the grab line on Rewind's bar, a phone's: its middle, or null)
const grabOf = p => p.evaluate(() => { const r = document.querySelector('#day .day-grab')?.getBoundingClientRect(); return r && r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; });
const dayPicked = async (p, z = 12) => { await dayBack(p); const t = await dayTrain(p, z); if (t) { await p.mouse.click(t.x, t.y); await sleep(1500); } };
// (the play button that shows: the compact row's while it plays)
const playClick = async p => fingerTap(p, await p.evaluate(() => (document.getElementById('day').classList.contains('compact') ? '#day .day-mini-play' : '#day .day-row .day-play')));
const speedTo = (p, i) => p.evaluate((i) => { const el = document.querySelector('#day .day-speed'); el.value = String(i); el.dispatchEvent(new Event('input', { bubbles: true })); }, i);
const dayClosed = async (p) => { if (await p.evaluate(() => window.__day?.isOpen)) { await fingerTap(p, '#day .day-x'); await sleep(800); } };
// (Rewind shut whatever its bar looks (the small one has its own ×))
const dayShut = async (p) => { if (await p.evaluate(() => window.__day?.isOpen)) { await p.evaluate(() => window.__day.close()); await sleep(800); } };
// (a lateness lit in Filter, once: its pill above the bar)
const lateFilter = async (p) => {
  if (await p.evaluate(() => Boolean(document.querySelector('#line [data-ln^="filter-late"]')))) return;
  await dayShut(p); await openFromMenu(p, 'filter'); await sleep(800);
  await p.evaluate(() => document.querySelector('#sheet .lg-p.t-late, #sheet .lg-p.t-some')?.click()); await sleep(600); await toRest(p);
};
// Rewind's trails at each speed (Max, 2026-12-04: "They should all look like the trails at 600, independant of rewind
// speed"). setup: Rewind paused at a busy moment (the latest 17:00, Swedish time, at least two hours before the live
// end: the same moment for every speed and for a before and an after made the same night), Mälardalen far enough out
// to hold a 40-minute trail, the trails on, the speed set. act: play, 6 s watched; what it says: the trails then, how
// long (their middle one's and the longest's length along the line), and the page's own frames in those 6 s.
const trailsSetup = async (p, speed) => {
  await dayOpen(p);
  await p.evaluate(() => {
    const v = window.__day, s = v.state(), clock = t => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', hour: '2-digit', minute: '2-digit' }).format(t);
    if (s.rate) v.play();   // (the speed before it still playing: paused)
    v.expand();
    let at = Math.floor((s.edge - 2 * 3600000) / 900000) * 900000;
    while (at > s.start + 3600000 && clock(at) !== '17:00') at -= 900000;
    v.seek(at > s.start + 3600000 ? at : s.edge - 2 * 3600000);
    window.__map.jumpTo({ center: [17.7, 59.4], zoom: 8, pitch: 0, bearing: 0 });
  });
  await until(p, () => !window.__day.state().waiting, 15000);
  if (await p.evaluate(() => document.querySelector('#day .day-trails').getAttribute('aria-pressed') !== 'true')) await fingerTap(p, '#day .day-trails');
  await speedTo(p, speed);
  await sleep(2500);
};
const trailsWatch = async (p) => {
  await playClick(p);
  p.__said = await p.evaluate(() => new Promise((done) => {
    const ts = [], t0 = performance.now();
    const km = (line) => { let m = 0; for (let i = 1; i < line.length; i++) m += Math.hypot((line[i][0] - line[i - 1][0]) * Math.cos(line[i][1] * Math.PI / 180), line[i][1] - line[i - 1][1]) * 111.195; return m; };
    const frame = (t) => {
      ts.push(t);
      if (t - t0 < 6000) { requestAnimationFrame(frame); return; }
      const gaps = ts.slice(1).map((x, i) => x - ts[i]).sort((a, b) => a - b);
      const lens = (window.__map.getSource('day-tails')?.serialize().data.features ?? []).map(f => km(f.geometry.coordinates)).sort((a, b) => a - b);
      // (trails of more than one colour: each place in the lateness the train had there, 2026-12-05)
      const many = (window.__map.getSource('day-tails')?.serialize().data.features ?? []).filter(f => new Set(f.properties.lates ?? []).size > 1).length;
      done(`after 6 s: ${lens.length} trails (${many} of more than one colour) of ${(window.__day.tailMs() / 60000).toFixed(1)} min, the middle one ${(lens[lens.length >> 1] ?? 0).toFixed(1)} km, the longest ${(lens.at(-1) ?? 0).toFixed(1)} km; ` +
        `the page drew ${gaps.length} frames (${(gaps.length / 6).toFixed(0)} a second), the middle one ${(gaps[gaps.length >> 1] ?? 0).toFixed(0)} ms, one in ten over ${(gaps[Math.floor(gaps.length * 0.9)] ?? 0).toFixed(0)} ms`);
    };
    requestAnimationFrame(frame);
  }));
};
// Rewind's trails when play stops (the scene "rewind pause with trails"; since 2026-12-05 they stay as they are, Max: "a
// pause should do just that - pause"; until then they drew back into their trains in 4 s). act: the pause tapped, then 5 s
// watched from the page's first frame that is paused; what it says: the trails at the pause, their length in all every
// half second after, when none was left, and, of the page's own frames until then, in how many the length in all grew
// or stood still, and the largest drop between two of them. The length is in km along the line: a trail's end passing
// a stop its train stood at shortens nothing for a while, so one trail may stand still; all of them at once may not.
const drawBackWatch = async (p) => {
  await p.evaluate(() => {
    window.__drawBack = new Promise((done) => {
      const km = (line) => { let m = 0; for (let i = 1; i < line.length; i++) m += Math.hypot((line[i][0] - line[i - 1][0]) * Math.cos(line[i][1] * Math.PI / 180), line[i][1] - line[i - 1][1]) * 111.195; return m; };
      const rows = [];
      let t0 = null;
      const frame = (t) => {
        if (t0 === null && !window.__day.state().rate) t0 = t;
        if (t0 !== null) {
          const lens = (window.__map.getSource('day-tails')?.serialize().data.features ?? []).map(f => km(f.geometry.coordinates));
          rows.push({ t: t - t0, n: lens.length, sum: lens.reduce((a, b) => a + b, 0), top: Math.max(0, ...lens) });
        }
        if (t0 === null || t - t0 < 5000) { requestAnimationFrame(frame); return; }
        const gone = rows.find(r => r.sum < 0.001)?.t ?? null, live = rows.filter(r => gone === null || r.t <= gone);
        let grew = 0, still = 0, stillMs = 0, run = 0, drop = 0, dropAt = 0;
        for (let i = 1; i < live.length; i++) {
          const d = live[i].sum - live[i - 1].sum, ms = live[i].t - live[i - 1].t;
          if (d > 0.001) grew++;
          if (Math.abs(d) <= 0.001) { still++; run += ms; stillMs = Math.max(stillMs, run); } else run = 0;
          if (-d > drop) { drop = -d; dropAt = live[i].t; }
        }
        const at = s => rows.find(r => r.t >= s * 1000) ?? rows.at(-1), first = rows[0];
        done(`at the pause: ${first.n} trails, ${first.sum.toFixed(0)} km in all, the longest ${first.top.toFixed(1)} km; every half second after, km in all (trails): ` +
          `${Array.from({ length: 10 }, (_, i) => { const r = at((i + 1) / 2); return `${((i + 1) / 2).toFixed(1)} s ${r.sum.toFixed(0)} (${r.n})`; }).join(', ')}; ` +
          `${gone === null ? 'trails still there after 5 s' : `none left from ${(gone / 1000).toFixed(2)} s`}; of the page's ${live.length} frames until then the length in all grew in ${grew} and stood still in ${still} ` +
          `(the longest standstill ${stillMs.toFixed(0)} ms); the largest drop between two frames ${drop.toFixed(1)} km (${(100 * drop / (first.sum || 1)).toFixed(1)} % of the start, at ${(dropAt / 1000).toFixed(2)} s)`);
      };
      requestAnimationFrame(frame);
    });
  });
  await playClick(p);
  p.__said = await p.evaluate(() => window.__drawBack);
};

// My location for someone abroad, or with location refused (the review before version 1, r3-3; Max, 2026-12-05): the
// browser's place faked (puppeteer's setGeolocation, the permission through the browser's context as
// tools/ideas-check.mjs does). setup: the page loaded again for every part, the map over Stockholm; act: a tap on the
// button, 3 s watched; what it says: the note's words, how far the map's middle moved, the button.
//   where [lon, lat]: the browser allows and gives that place;
//   'refused': the page loaded while the browser allowed, then it refuses (the answer a "no" to its question gives);
//   'refused before': the browser refused before the page was loaded (a "no" given long ago: the button is off from
//   the start, and a tap on it must still say why).
// Loaded again each time: the control decides as the page loads whether its button works; and once the page watches
// the place (src/ride.js, from the first fix on) the test browser answers the button's own question only when its
// faked place changes, then with "not available" first (found 2026-12-05: New York's tap got no answer at all).
const locationSetup = async (p, where) => {
  await toRest(p);
  const place = Array.isArray(where);
  await p.browserContext().overridePermissions(new URL(p.url()).origin, where === 'refused before' ? [] : ['geolocation']);
  if (place) await p.setGeolocation({ latitude: where[1], longitude: where[0], accuracy: 20 });
  await p.reload({ waitUntil: 'domcontentloaded' });
  await until(p, () => Boolean(window.__stack?.top()) && (window.__trains?.count ?? 0) > 0 && Boolean(document.querySelector('.maplibregl-ctrl-geolocate')), 30000);
  await sleep(3000);
  if (where === 'refused') await p.browserContext().overridePermissions(new URL(p.url()).origin, []);
  await p.evaluate(() => window.__map.jumpTo({ center: [18.06, 59.33], zoom: 13, pitch: 0, bearing: 0 }));
  await sleep(1200);
};
const locationTap = async (p) => {
  const from = await p.evaluate(() => { const c = window.__map.getCenter(); return { lon: c.lng, lat: c.lat, zoom: window.__map.getZoom() }; });
  await fingerTap(p, '.maplibregl-ctrl-geolocate');
  await sleep(3000);
  p.__said = await p.evaluate((from) => {
    const m = window.__map, c = m.getCenter(), n = document.querySelector('#map .map-note'), b = document.querySelector('.maplibregl-ctrl-geolocate');
    const km = Math.hypot((c.lng - from.lon) * Math.cos(from.lat * Math.PI / 180), c.lat - from.lat) * 111.195;
    return `after 3 s: ${!n || n.hidden ? 'no note' : `the note "${n.textContent}"`}; the map's middle ${km < 0.001 ? 'has not moved' : `moved ${km.toFixed(1)} km`}, zoom ${from.zoom.toFixed(1)} then ${m.getZoom().toFixed(1)}; the button ${b.disabled ? 'switched off' : 'on'}`;
  }, from);
};

// The open train's trip goes on under its next internal number (VR 2021 at Nässjö, 23001 -> 23002, 2026-11-28): the card
// follows it and its line stays (src/route-overlay.js handover). setup: the card open, the new number's first report in
// (the change comes at the next second's tick); act: until the card has changed.
const handoverSetup = async (p) => {
  await toRest(p);
  const key = await openTrainByNumber(p, '2021');
  p.__from = key;
  if (!await until(p, k => window.__trains.reports().some(r => String(r.number) === '2021' && `train:${r.id}` !== k), 400000, key))
    throw new Error('train number change: no report of the next number came (the fixture: tools/handover-fixture.mjs)');
};
const handoverAct = p => until(p, k => window.__stack.top() !== k, 4000, p.__from);

// ---- The ride page, and loads that fail (2026-12-05; the review before version 1, r5-7 and r5-8) ----
// The page loaded again, in Swedish (the texts' first language). A reload also brings back the replay's saved answers,
// which some of these scenes take away: those stay last in SCENES.
const inSwedish = async (p) => {
  await p.evaluate(() => { const h = new URLSearchParams(location.hash.slice(1)); h.set('lang', 'sv'); history.replaceState(null, '', `#${h.toString().replace(/%2F/g, '/')}`); });
  await p.reload({ waitUntil: 'domcontentloaded' });
  await until(p, () => Boolean(window.__stack?.top()) && (window.__trains?.count ?? 0) > 0, 30000);
  await sleep(3000);
};
// A look chosen with Settings' own button (it waits in the page while Settings is shut), and stored by the page itself
const lookChosen = async (p, look) => {
  await p.evaluate(v => document.querySelector(`#settings .seg[data-key="theme"] [data-v="${v}"]`).click(), look);
  if (!(await p.evaluate(v => JSON.parse(localStorage.getItem('settings') ?? '{}')?.theme === v, look))) throw new Error(`the look ${look} was not stored (Settings' button did not take the click)`);
};
// About open at full (its More tapped where there is one), and its last line glided into view
const aboutOpen = async (p) => { await openFromMenu(p, 'about'); await p.evaluate(() => { const m = document.querySelector('#sheet button.panel-more'); if (m && m.offsetParent) m.click(); }); await sleep(1200 * SLOW); };
const aboutEnd = p => p.evaluate(() => document.getElementById('about-version').scrollIntoView({ block: 'end', behavior: 'smooth' }));
// The page's own copy of src/trafikverket.js as window.__tv (the dev server stamps a file edited since it started,
// "?t=…": a plain import would be a second copy, and the page's saved answers untouched)
const ownTimetable = p => p.evaluate(async () => {
  window.__tv = await import(performance.getEntriesByType('resource').map(e => e.name).findLast(u => new URL(u).pathname.endsWith('/src/trafikverket.js')) ?? '/src/trafikverket.js');
});
const publicTrains = p => p.evaluate(() => window.__trains.reports().filter(r => /^\d+$/.test(String(r.number))).map(r => r.id).slice(0, 12));
// A train whose ride page counts down with "≈" (late, no expected time: the card's guess), else the first one
const guessedTrain = async (p) => {
  const ids = await publicTrains(p);
  for (const id of ids) {
    await p.evaluate(id => window.__stack.open(`ride:${id}`), id);
    await until(p, () => Boolean(document.querySelector('.ride-next, .ride .state:not(.loading)')), 5000);
    const guess = await p.evaluate(() => document.querySelector('.ride-min')?.textContent.includes('≈') ?? false);
    await toRest(p);
    if (guess) return id;
  }
  return ids[0];
};
// A trip made up for a train on the map, every stop cancelled (Malmö C → Lund C → Hässleholm C): its id
const cancelledTrip = p => p.evaluate(() => {
  const r = window.__trains.reports().find(x => /^\d+$/.test(String(x.number)));
  const row = (sig, act, min) => ({ ActivityType: act, Advertised: true, AdvertisedTimeAtLocation: new Date(window.__now() + min * 60000).toISOString(), AdvertisedTrainIdent: String(r.number),
    Canceled: true, Deleted: false, LocationSignature: sig, OperationalTrainNumber: r.operational, ScheduledDepartureDateTime: `${r.date}T00:00:00.000+01:00`, FromLocation: [{ LocationName: 'M' }], ToLocation: [{ LocationName: 'Hm' }] });
  window.__tv.useSavedRoutes(async () => ({ TrainAnnouncement: [row('M', 'Avgang', 5), row('Lu', 'Ankomst', 17), row('Lu', 'Avgang', 19), row('Hm', 'Ankomst', 45)] }));
  return r.id;
});
// A trip made up for a train on the map (Malmö C → Lund C → Hässleholm C), its answer held back ms (a first fetch from
// Cloudflare, 2026-12-08: the card's loading tile shows only after 0.3 s): its id
const slowTrip = async (p, ms) => (await until(p, () => window.__trains?.reports().some(x => /^\d+$/.test(String(x.number))), 20000), p.evaluate((ms) => {
  const r = window.__trains.reports().find(x => /^\d+$/.test(String(x.number)));
  const row = (sig, act, min) => ({ ActivityType: act, Advertised: true, AdvertisedTimeAtLocation: new Date(window.__now() + min * 60000).toISOString(), AdvertisedTrainIdent: String(r.number),
    Canceled: false, Deleted: false, LocationSignature: sig, OperationalTrainNumber: r.operational, ScheduledDepartureDateTime: `${r.date}T00:00:00.000+01:00`, FromLocation: [{ LocationName: 'M' }], ToLocation: [{ LocationName: 'Hm' }] });
  window.__tv.useSavedRoutes(async () => { await new Promise(res => setTimeout(res, ms)); return { TrainAnnouncement: [row('M', 'Avgang', 5), row('Lu', 'Ankomst', 17), row('Lu', 'Avgang', 19), row('Hm', 'Ankomst', 45)] }; });
  return r.id;
}, ms));
// The page's saved routes (useSavedRoutes) or boards (useSavedBoards) fail as a cut connection does (a TypeError,
// "Failed to fetch") or as a server's bad answer ("card-17.json: 503")
const failing = (p, what, cut) => p.evaluate((what, cut) => window.__tv[what](async () => { throw cut ? new TypeError('Failed to fetch') : new Error('card-17.json: 503'); }), what, cut);
const openKey = (p, key) => p.evaluate(key => window.__stack.open(key, { fromMap: true }), key);
// Planned maintenance (src/notice.js): the tools' own notice, starting inH hours from the page's clock, an hour long; as:
// the look whatever the data does ('down' stands for the data paused after the start, as /dev's --as does)
const noticeSet = (p, as = null, inH = 3) => p.evaluate((as, inH) => { const t = window.__now(); window.__notice.set({ v: 1, from: t + inH * 3600e3, until: t + (inH + 1) * 3600e3, ...(as ? { as } : {}) }); }, as, inH);
const noticeOff = p => p.evaluate(() => window.__notice.set(null));
// What the site tells an installed app (src/app-notes.js): the page as the app (window.__asApp), the notice file's app
// part; appOff: the page as the website again, nothing closed remembered.
const appSet = (p, app) => p.evaluate((app) => { window.__asApp = true; window.__notice.set(app ? { v: 1, app } : null); }, app);
const appOff = p => p.evaluate(() => { window.__asApp = false; window.__unreached = false; window.__notice.set(null); localStorage.removeItem('appNotesClosed'); });
// (near the longest a message may be, 100 characters: src/app-notes.js MSG_MAX)
const appMsg = { sv: 'Nytt: tunnelbanan och spårvagnarna i Stockholm kommer i nästa version. Uppdatera då för att se dem.',
  en: "New: Stockholm's metro and trams come in the next version. Update when it's out to see them move." };
const noticeDown = async (p) => { await toRest(p); await noticeSet(p, 'down', -0.5); await sleep(1500); };

// name, setup (to the moment before), act (the move filmed), ms (how long after it), live (only with --live), files
// (only with --files), handover (only on the number change's replay), frames (most kept, 40 if not given), spread (a
// long move: that many frames evenly from all that were painted, each with its time after the move's start, not the
// first ones numbered), whole (a computer's whole screen in each frame, not the sheet's corner), tall (a computer's frames: the sheet's side of the screen at full height, not only its top corner), touch (a phone's only). An act may leave a line in page.__said: written under the scene's name and beside its file.
const SCENES = [
  { name: 'train number change', only: '-handover', frames: 150, setup: handoverSetup, act: handoverAct, ms: 2500 },
  // (the way ahead not known, TODO 77: VR 2021 at 09:17 with Skövde taken out; the line dashed straight to Alingsås, the
  // card's box on the full card)
  { name: 'way not known open', only: '-detour', frames: 120, setup: searched2021,
    act: p => p.evaluate(() => document.querySelector('#search-results [data-go^="train:"]')?.click()), ms: 4500 },
  { name: 'way not known full', only: '-detour', frames: 60, setup: async (p) => { await toRest(p); await openTrainByNumber(p, '2021'); await sleep(2500); },
    act: p => p.evaluate(() => document.querySelector('#panel .panel-more')?.click()), ms: 1600 },
  { name: 'way not known close', only: '-detour', frames: 60, setup: async (p) => { await toRest(p); await openTrainByNumber(p, '2021'); await sleep(2500); },
    act: clickMap, ms: 1600 },
  // (the train card at its lowest, a finger's tap on the map: the card goes; Max's phone, 2026-11-29: "With most
  // compacted train card dismissed there is a animation bug when card goes away")
  { name: 'train compact map tap', setup: async (p) => { await trainMidTrip(p); await p.evaluate(() => window.__stack.setLevel(0)); await sleep(1200 * SLOW); p.__q = await emptyMap(p); },
    act: async (p) => { if (p.__q) await p.touchscreen.tap(p.__q.x, p.__q.y); }, ms: 1600, frames: 60 },
  // (another train picked from a compact card: it slides in and rises in one motion, never slides and then grows;
  // Max's phone, 2026-12-01; page-motion-check)
  { name: 'train compact → another train', setup: async (p) => { await trainMidTrip(p); await p.evaluate(() => window.__stack.setLevel(0)); await sleep(1200 * SLOW);
    p.__other = await p.evaluate(() => window.__trains.reports().map(r => r.id).find(id => !window.__stack.keys().includes(`train:${id}`))); },
    act: p => p.evaluate(id => window.__stack.open(`train:${id}`, { fromMap: true }), p.__other), ms: 1200 },
  // (at its opening height too: closed in that one tap, never down to compact first; Max, 2026-11-29)
  { name: 'train half map tap', setup: async (p) => { await trainMidTrip(p); await sleep(1200 * SLOW); p.__q = await emptyMap(p); },
    act: async (p) => { if (p.__q) { if (p.viewport()?.hasTouch) await p.touchscreen.tap(p.__q.x, p.__q.y); else await p.mouse.click(p.__q.x, p.__q.y); } }, ms: 1600, frames: 60 },
  // (the card down to its smallest and up again, five times, by a tap on its number: the trip line (the progress bar)
  // must come back whole each time; Max's phone, 2026-12-05: "can be stuck in a dimmed mode when minimizing fully and
  // expanding again. Sometimes it pops back to fill color, but sometimes stuck dimmed". What it says: the line's
  // opacity 1.5 s after each rise, and any of its animations left paused)
  { name: 'train lowest → half, the trip line', setup: async (p) => { await trainMidTrip(p); await sleep(1200 * SLOW); },
    act: async (p) => {
      const seen = [];
      for (let i = 0; i < 5; i++) {
        await p.evaluate(() => window.__stack.setLevel(0));
        await sleep(900);
        const q = await p.evaluate(() => { const r = document.querySelector('#panel .panel-title strong')?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; });
        if (!q) break;
        if (p.viewport()?.hasTouch) await p.touchscreen.tap(q.x, q.y); else await p.mouse.click(q.x, q.y);
        await sleep(1500);
        seen.push(await p.evaluate(() => {
          const el = document.querySelector('#panel .cd-trip');
          if (!el) return 'no line';
          const paused = el.getAnimations().filter(a => a.playState !== 'running' && a.playState !== 'finished').map(a => a.playState);
          return `level ${window.__stack.level}, opacity ${Number(getComputedStyle(el).opacity).toFixed(2)}${paused.length ? `, ${paused.join('/')} animation(s)` : ''}`;
        }));
      }
      p.__said = `after each rise: ${seen.join('; ')}`;
    }, ms: 600, frames: 20 },
  // (a tap on the card's number at half: the card goes down to its smallest and stays there; until 2026-12-05 the tap's
  // own click raised it again, a jump down and back up: sheet-check step 4; Max: "Fix")
  { name: 'train half number tap', setup: async (p) => { await trainMidTrip(p); await sleep(1200 * SLOW);
      p.__q = await p.evaluate(() => { const r = document.querySelector('#panel .panel-title strong')?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; }); },
    act: async (p) => { if (p.__q) { if (p.viewport()?.hasTouch) await p.touchscreen.tap(p.__q.x, p.__q.y); else await p.mouse.click(p.__q.x, p.__q.y); } }, ms: 1600, frames: 60 },
  // (a finger moving the map: a phone's train card goes to its smallest, a computer's stays; Max's phone, 2026-11-29)
  { name: 'train half map drag', setup: async (p) => { await trainMidTrip(p); await sleep(1200 * SLOW); p.__q = await emptyMap(p); },
    act: async (p) => { if (p.__q) await fingerDrag(p, p.__q, { x: p.__q.x - 80, y: p.__q.y + 40 }); }, ms: 1600, frames: 60 },
  // (a phone's two-finger pinch beside the followed train, the fingers also moving: the map zooms around them and
  // moves with them, the train followed at the spot it ends at; Max, 2026-11-30: "it zoomed relative to where you put
  // your fingers. Also you could pan while in this mode")
  { name: 'train half map pinch', setup: async (p) => { await trainMidTrip(p); await sleep(1200 * SLOW); p.__q = await emptyMap(p); },
    act: async (p) => {
      if (!p.__q || !p.viewport()?.hasTouch) return;
      const cdp = await p.createCDPSession(), q = p.__q, t = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y, id]) => ({ x, y, id })) });
      await t('touchStart', [[q.x - 20, q.y, 1], [q.x + 20, q.y, 2]]);
      for (let i = 1; i <= 12; i++) { await t('touchMove', [[q.x - 20 - 2 * i + 3 * i, q.y + i, 1], [q.x + 20 + 2 * i + 3 * i, q.y + i, 2]]); await sleep(30); }
      await t('touchEnd', []);
    }, ms: 1800, frames: 70 },
  // (a pinch whose last finger lifts from the card, the part of the card under that finger drawn again meanwhile (a
  // card's tiles are, as their minutes change; here that part is swapped for its copy): the finger's end went to the
  // part that had left the page and never reached the document, the sheet went on holding "a pinch", and the next tap
  // on the map did nothing; the review before version 1, r4-6. Then, 0.6 s after the fingers, a tap on the map: the
  // card closes, as in 'train half map tap' and 'train compact map tap'; and a second tap. A phone's only)
  { name: 'train half map pinch, then a map tap', setup: async (p) => { await trainMidTrip(p); await sleep(1200 * SLOW); p.__q = await emptyMap(p); },
    act: async (p) => {
      if (!p.__q) return;
      const cdp = await p.createCDPSession(), q = p.__q, t = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y, id]) => ({ x, y, id })) });
      // (the second finger's place, and the part of the card it will touch: the one that is swapped)
      const c = await p.evaluate(() => { const r = document.querySelector('#panel .cd-late, #panel .cd-tiles > *').getBoundingClientRect(), at = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        window.__touched = document.elementFromPoint(at.x, at.y); return at; });
      await t('touchStart', [[q.x, q.y, 1]]);
      await t('touchStart', [[q.x, q.y, 1], [c.x, c.y, 2]]);
      for (let i = 1; i <= 8; i++) { await t('touchMove', [[q.x - 3 * i, q.y - 2 * i, 1], [c.x, c.y, 2]]); await sleep(30); }
      const swapped = await p.evaluate(() => { const el = window.__touched; if (!el?.closest('#panel')) return null; el.replaceWith(el.cloneNode(true)); return `${el.tagName.toLowerCase()}${el.className ? `.${el.className}` : ''}`; });
      // (the map's finger lifts first: a move that no longer names it; an end names no fingers and lifts all that are left)
      await t('touchMove', [[c.x, c.y, 2]]);
      await sleep(60);
      await t('touchEnd', []);                 // (then the card's)
      await sleep(600);
      const now = () => p.evaluate(() => `${window.__stack.top()} at height ${window.__stack.level}`);
      const mid = await now();
      await p.touchscreen.tap(q.x, q.y);
      await sleep(1200);
      const one = await now();
      // (a second tap, said too: with the fault the first did nothing and the one after it closed the card)
      await p.touchscreen.tap(q.x, q.y);
      await sleep(1200);
      p.__said = `the part of the card under the second finger swapped: ${swapped ?? 'none found'}; 0.6 s after the fingers lifted: ${mid}; after a tap on the map: ${one}; after a second tap: ${await now()}`;
    }, ms: 0, spread: true, frames: 18, touch: true },
  { name: 'train full map drag', setup: async (p) => { await trainMidTrip(p); await p.evaluate(() => window.__stack.setLevel(2)); await sleep(1200 * SLOW);
    // (a phone at full: only the strip of map at the top is left, above the sheet's grip)
    p.__q = (await emptyMap(p)) ?? await p.evaluate(() => ({ x: innerWidth / 2 + 60, y: Math.max(8, (document.getElementById('sheet').getBoundingClientRect().top - 24) / 2) })); },
    act: async (p) => { if (p.__q) await fingerDrag(p, p.__q, { x: p.__q.x - 80, y: p.__q.y + 20 }); }, ms: 1600, frames: 60 },
  // (a phone's page at full: the only map is the strip at the top; one tap closes it, Max's question 2 of 2026-11-29)
  { name: 'page full map tap', setup: async (p) => { await openFromMenu(p, 'settings'); await p.evaluate(() => window.__stack.setLevel(2)); await sleep(900 * SLOW);
    p.__q = await p.evaluate(() => { const top = document.getElementById('sheet').getBoundingClientRect().top, wide = innerWidth >= 600;
      for (let y = wide ? 300 : 8; y < (wide ? innerHeight - 60 : top - 6); y += 6) for (let x = wide ? 600 : 100; x < innerWidth - 80; x += 20) {
        if (document.elementFromPoint(x, y)?.tagName === 'CANVAS' && !window.__map.queryRenderedFeatures([[x - 30, Math.max(0, y - 30)], [x + 30, y + 30]]).some(f => /train|station/.test(f.layer.id) || f.layer.type === 'symbol')) return { x, y };
      }
      return null; }); },
    act: async (p) => { if (p.__q) { if (p.viewport()?.hasTouch) await p.touchscreen.tap(p.__q.x, p.__q.y); else await p.mouse.click(p.__q.x, p.__q.y); } }, ms: 1500, frames: 50 },
  // (labels going round their trains and stations as the distances change: they glide there, no pop; Max, 2026-11-29:
  // "Labels pop to their optimal location. Have them move smoothly into place")
  { name: 'labels zoom out', setup: async (p) => { await toRest(p); await p.evaluate(() => window.__map.jumpTo({ center: [18.058, 59.331], zoom: 14.6 })); await sleep(1500); },
    act: p => p.evaluate(() => window.__map.easeTo({ zoom: 13.1, duration: 2200 })), ms: 2600, frames: 90 },
  { name: 'menu open', setup: toRest, act: p => p.click('#nav-button') },
  { name: 'menu close by its button', setup: async (p) => { await toRest(p); await openMenu(p); }, act: p => p.click('#nav-button') },
  { name: 'menu close by the map', setup: async (p) => { await toRest(p); await openMenu(p); }, act: clickMap },
  // (a lateness filter lit: its pill goes with the chips as the menu comes, and comes back with them; a phone's map buttons
  // too; Max, 2026-11-30: "the pill/s for that does not go away when menu is called")
  { name: 'menu open with a filter', setup: async (p) => { await lateFilter(p); await toRest(p); }, act: p => p.click('#nav-button'), ms: 900 },
  { name: 'menu close with a filter', setup: async (p) => { await lateFilter(p); await toRest(p); await openMenu(p); }, act: p => p.click('#nav-button'), ms: 900 },
  // (a map tap leaves Settings for Home at rest: the menu stays shut; it slid out again; the code review of 2026-11-28)
  { name: 'settings → map click', setup: async (p) => { await openFromMenu(p, 'settings'); await sleep(800); }, act: clickMap, ms: 1500 },
  { name: 'menu → filter', setup: async (p) => { await toRest(p); await openMenu(p); }, act: p => p.click('#open-filter'), ms: 1300 },
  { name: 'filter more', setup: async (p) => { await openFromMenu(p, 'filter'); await until(p, () => Boolean(document.querySelector('#sheet [data-act="comore"]:not([hidden])')), 20000); await sleep(600 * SLOW); }, act: p => p.evaluate(() => document.querySelector('#sheet [data-act="comore"]').click()), ms: 1500 },
  { name: 'filter fewer', setup: async (p) => { await openFromMenu(p, 'filter'); await until(p, () => Boolean(document.querySelector('#sheet [data-act="comore"]:not([hidden])')), 20000); await sleep(600); await p.evaluate(() => document.querySelector('#sheet [data-act="comore"]').click()); await sleep(1500 * SLOW); }, act: p => p.evaluate(() => document.querySelector('#sheet [data-act="comore"]').click()), ms: 1500 },
  // (a lateness lit, back on the map: its pill above the bar in that lateness's colour; Max, 2026-11-28)
  { name: 'filter late → map', setup: async (p) => { await openFromMenu(p, 'filter'); await sleep(800); await p.evaluate(() => document.querySelector('#sheet .lg-p.t-late, #sheet .lg-p.t-some')?.click()); await sleep(800 * SLOW); }, act: p => p.keyboard.press('Escape'), ms: 1300 },
  { name: 'filter → back', setup: async (p) => { await p.evaluate(() => document.querySelector('#line [data-ln^="filter-late"] .line-x')?.click()); await openFromMenu(p, 'filter'); await sleep(800); }, act: p => p.keyboard.press('Escape'), ms: 1300 },
  { name: 'menu → settings', setup: async (p) => { await toRest(p); await openMenu(p); }, act: p => p.click('#open-settings'), ms: 1300 },
  { name: 'settings → back', setup: async (p) => { await openFromMenu(p, 'settings'); await sleep(800); }, act: p => p.keyboard.press('Escape'), ms: 1300 },
  // About: its top (the buttons, the bug address to copy) and its end (the privacy note; 2026-12-03)
  { name: 'menu → about', setup: async (p) => { await toRest(p); await openMenu(p); }, act: p => p.click('#help-button'), ms: 1300 },
  { name: 'about end', setup: async (p) => { await openFromMenu(p, 'about'); await p.evaluate(() => { const m = document.querySelector('#sheet button.panel-more'); if (m && m.offsetParent) m.click(); }); await sleep(1200 * SLOW); },
    act: p => p.evaluate(() => document.getElementById('about-version').scrollIntoView({ block: 'end', behavior: 'smooth' })), ms: 1200 },
  // (a computer's card is taller than the corner the frames above show: its end, the credits' last line with the link
  // to the licence texts, on the sheet's side of the screen at full height; tall, 2026-12-05)
  { name: 'about end whole card', wide: true, tall: true, spread: true, frames: 12, setup: aboutOpen, act: aboutEnd, ms: 1200 },
  // (a map tap: the page and the menu go, Home doesn't open the menu again; Max, 2026-11-28)
  { name: 'settings → map click', setup: async (p) => { await openFromMenu(p, 'settings'); await sleep(800); }, act: clickMap, ms: 1500 },
  // (a station opened from the map: on a computer it opens tall, 2026-11-28, UI review question 6)
  { name: 'station open', setup: toRest, act: station, ms: 1600 },
  { name: 'station → map click', setup: async (p) => { await toRest(p); await station(p); await sleep(2000); }, act: clickMap },
  { name: 'station → back', setup: async (p) => { await toRest(p); await station(p); await sleep(2000); }, act: p => p.keyboard.press('Escape') },
  { name: 'chip → statistik', setup: toRest, act: p => p.evaluate(() => document.querySelector('#chips [data-chip="stats"]').click()), ms: 1300 },
  { name: 'chip → störningar', live: true, setup: toRest, act: p => p.evaluate(() => document.querySelector('#chips [data-chip="dislist"]').click()), ms: 1300 },
  { name: 'chip → sparade',setup: toRest, act: p => p.evaluate(() => document.querySelector('#chips [data-chip="saved"]').click()), ms: 1300 },
  // (each of Home's three cards closed every way: its chip again, Esc, a map click; Max, 2026-11-26: "When closing either
  // störningar, sparade or statistik the card visually buggs out when closing. Clipping the search bar")
  ...[['stats', 'statistik'], ['saved', 'sparade'], ['dislist', 'störningar']].flatMap(([chip, word]) => [
    { name: `${word} → closed by its chip`, live: chip === 'dislist', setup: async (p) => { await openChip(p, chip); await sleep(800); }, act: p => p.click(`#sheet .sh-chips [data-chip="${chip}"]`) },
    { name: `${word} → closed by Esc`, live: chip === 'dislist', setup: async (p) => { await openChip(p, chip); await sleep(800); }, act: p => p.keyboard.press('Escape') },
    { name: `${word} → closed by the map`, live: chip === 'dislist', setup: async (p) => { await openChip(p, chip); await sleep(800); }, act: clickMap },
  ]),
  // (Störningar's rail work fold opened and shut; Max, 2026-11-26: "expanding and contracting the card leaves a lot of
  // empty space"; --live)
  { name: 'störningar fold open', live: true, setup: async (p) => { await openChip(p, 'dislist'); await sleep(1500); if (await p.evaluate(() => document.querySelector('.dis-fold')?.getAttribute('aria-expanded') === 'true')) { await p.click('.dis-fold'); await sleep(2500); } }, act: p => p.click('.dis-fold'), ms: 1600 },
  { name: 'störningar fold shut', live: true, setup: async (p) => { await openChip(p, 'dislist'); await sleep(1500); if (await p.evaluate(() => document.querySelector('.dis-fold')?.getAttribute('aria-expanded') !== 'true')) { await p.click('.dis-fold'); await sleep(2500); } }, act: p => p.click('.dis-fold'), ms: 2600 },
  { name: 'statistik → sparade', setup: async (p) => { await openChip(p, 'stats'); await sleep(800); }, act: p => p.click('#sheet .sh-chips [data-chip="saved"]') },
  { name: 'train status open', setup: p => trainWithStatus(p, false), act: p => p.evaluate(() => document.querySelector('#panel .tv-toggle')?.click()) },
  { name: 'train status shut', setup: p => trainWithStatus(p, true), act: p => p.evaluate(() => document.querySelector('#panel .tv-toggle')?.click()) },
  // (a train not on the map, from the search: the card opens with its "Not on the map yet · leaves …" line over the
  // tiles; src/panel.js offMap, 2026-12-05. Live: the night train 94 leaves Stockholm C in the evening.)
  { name: 'train not on map open', live: true, setup: async (p) => { await toRest(p); await openSearch(p); await typeSearch(p, '94');
    await until(p, () => Boolean(document.querySelector('#search-results [data-go^="train:"]')) && !document.querySelector('#search-results .state.loading'), 10000); },
  act: p => p.evaluate(() => { const rows = [...document.querySelectorAll('#search-results [data-go^="train:"]')]; (rows.find(b => /^94\b/.test(b.innerText.trim())) ?? rows[0])?.click(); }), ms: 2500 },
  // (the line glides open and shut over the tiles of an open card: a train leaving the map, its trip over (seen live
  // with 940 at Uppsala C, the tiles a row down in one frame before the box), or coming onto it; put on by hand here,
  // the same box and glide)
  { name: 'train off-map line opens', frames: 110, setup: async (p) => { await trainMidTrip(p); await sleep(1200 * SLOW); },
    act: p => p.evaluate(() => { window.__offMap = 'Not on the map · its trip is over'; }), ms: 2200 },
  { name: 'train off-map line shuts', frames: 110, setup: async (p) => { await trainMidTrip(p); await p.evaluate(() => { window.__offMap = 'Not on the map · its trip is over'; }); await sleep(2500 * SLOW); },
    act: p => p.evaluate(() => { window.__offMap = ''; }), ms: 2200 },
  // (a train on the map with no passing reported yet, standing at its first platform: no "Not on the map" line, its
  // lateness from its route; the last code review, 2026-12-24, finding 4. Its passing is hidden by hand here)
  { name: 'train on map lateness unknown', setup: async (p) => { await trainMidTrip(p); p.__id = await p.evaluate(() => window.__stack.top().replace(/^train:/, '')); await toRest(p);
    await p.evaluate((id) => { const l = window.__lateness, get = l.get; l.get = k => (k === id ? null : get(k)); }, p.__id); },
  act: async (p) => { await p.evaluate(id => window.__stack.open(`train:${id}`), p.__id); await sleep(2000);
    p.__said = await p.evaluate(id => `on the map: ${Boolean(window.__trains.get(id))}; its lateness known: ${Boolean(window.__lateness.get(id))}; the line over the tiles: "${document.querySelector('#panel .cd-off-wrap')?.innerText.trim() ?? ''}"`, p.__id); }, ms: 600 },
  { name: 'train i on', setup: p => trainWithStatus(p, false), act: p => p.evaluate(() => document.querySelector('#panel .panel-info')?.click()) },
  // (full to compact by "Mindre ⌃"; Max, 2026-11-26: "after the contration the small card jumps a few pixels up and down")
  { name: 'train less', setup: p => trainWithStatus(p, false), act: p => p.evaluate(() => document.querySelector('#panel .panel-more')?.click()), ms: 1600 },
  // (compact → full by "Mer": 2026-11-28)
  { name: 'train more', setup: p => trainMidTrip(p).then(async () => { await p.evaluate(() => window.__stack.setLevel(1)); await sleep(1200 * SLOW); }), act: p => p.evaluate(() => document.querySelector('#panel .panel-more')?.click()), ms: 1600 },
  // (full to compact after the glide to the train's place: the page was scrolled; the round's check, 2026-11-28)
  { name: 'train less after glide', setup: p => trainMidTrip(p).then(async () => { await p.evaluate(() => window.__stack.setLevel(1)); await sleep(1200 * SLOW); await p.evaluate(() => document.querySelector('#panel .panel-more')?.click()); await sleep(2500 * SLOW); }), act: p => p.evaluate(() => document.querySelector('#panel .panel-more')?.click()), ms: 1600 },
  { name: 'search open', setup: toRest, act: p => p.evaluate(() => document.querySelector('#sheet .sh-field input, #sheet .sh-field')?.click()) },
  // (Rewind: the bar in its place at once, the chips with it; Max, 2026-11-27: "after a short moment the störningar,
  // sparade and statistik pills reappear and push it down")
  { name: 'rewind open', files: true, setup: async (p) => { await dayClosed(p); await toRest(p); await openMenu(p); }, act: p => p.click('#open-day'), ms: 1300 },
  // (Max, 2026-11-27: load only what is shown, with feedback: the first slot, not fetched yet, says Loading and shimmers)
  { name: 'rewind loading', files: true, setup: async (p) => { await dayOpen(p); }, act: p => p.evaluate(() => { const s = window.__day.state(); window.__day.seek(s.start + 5 * 60000); }), ms: 1500 },
  // (☰'s menu over the bar: Max, 2026-11-27, "Menu is hidden behind the rewind UI")
  // (a computer's: a phone has no search bar, so no ☰, while Rewind is open at Home since 2026-11-29)
  { name: 'menu over rewind', files: true, wide: true, setup: async (p) => { await dayOpen(p); }, act: p => p.click('#nav-button'), ms: 900 },
  // (Rewind's × with the menu open: Rewind closes, the menu too; Max, 2026-11-28: "the x to close rewind doesnt work")
  { name: 'rewind × with the menu open', files: true, wide: true, setup: async (p) => { await dayOpen(p); await p.click('#nav-button'); await sleep(900); }, act: p => fingerTap(p, '#day .day-x'), ms: 1200 },
  { name: 'rewind play', files: true, setup: async (p) => { await dayBack(p); await speedTo(p, 2); }, act: p => playClick(p), ms: 1500 },
  // (the drops far out, the page's own since 2026-12-02 (src/dots-gl.js; Max's phones: Rewind ×60 far out 8-9 and 14-16
  // frames a second): playing ×60 at zoom 6.3, the camera still, so they are on their own canvas with the map not drawn
  // again; their labels the page's. A drop must never vanish, double or lag its label for a frame)
  { name: 'drops rewind far', files: true, setup: async (p) => { await dayBack(p); await speedTo(p, 2);
    await p.evaluate(() => window.__map.jumpTo({ center: [16, 59], zoom: 6.3, pitch: 0, bearing: 0 })); await sleep(2500); }, act: p => playClick(p), ms: 1500 },
  // (... and a finger's pan there while it plays: the drops drawn into the map's frames, then back on their own canvas)
  { name: 'drops rewind far pan', files: true, setup: async (p) => { await dayBack(p); await speedTo(p, 2);
    await p.evaluate(() => window.__map.jumpTo({ center: [16, 59], zoom: 6.3, pitch: 0, bearing: 0 })); await sleep(2500); await playClick(p); await sleep(800); p.__q = await emptyMap(p); },
    act: async (p) => { if (p.__q) await fingerDrag(p, p.__q, { x: p.__q.x - 90, y: p.__q.y + 50 }); }, ms: 1600, frames: 60 },
  // (live at middle zoom, the train numbers the page's since 2026-12-02 (Max: "1"): a finger's pan; every number stays
  // under its drop and none blinks)
  { name: 'labels live pan', setup: async (p) => { await p.evaluate(() => window.__map.jumpTo({ center: [17.95, 59.37], zoom: 9.5, pitch: 0, bearing: 0 })); await sleep(3000); p.__q = await emptyMap(p); },
    act: async (p) => { if (p.__q) await fingerDrag(p, p.__q, { x: p.__q.x - 80, y: p.__q.y + 60 }); }, ms: 1600, frames: 60 },
  // (a finger's tap on a drop that belongs to an "N trains" label: the group's list opens and no mouse's hover label
  // is left under the finger (the review before version 1, r3-4: a tap makes the browser send a pretend mouse move).
  // What it says: the hover label 1.2 s after the tap)
  { name: 'group drop tap', touch: true, setup: async (p) => { await toRest(p); await p.evaluate(() => window.__map.jumpTo({ center: [18.06, 59.33], zoom: 9.5, pitch: 0, bearing: 0 })); await sleep(3000); p.__q = await groupDrop(p); },
    act: async (p) => {
      if (!p.__q) { p.__said = 'no drop of a group in view: nothing tapped'; return; }
      await p.touchscreen.tap(p.__q.x, p.__q.y);
      await sleep(1200);
      p.__said = `tapped a drop under the label "${p.__q.n}" at ${Math.round(p.__q.x)}, ${Math.round(p.__q.y)}; 1.2 s later the page: ${await p.evaluate(() => window.__stack.top())}; the hover label: ${await p.evaluate(() => { const el = document.querySelector('.near-label.hover'); return el?.isConnected ? `"${el.textContent}" (left on the map)` : 'none'; })}`;
    }, ms: 300, frames: 60 },
  // (live, tilted and turning: the drops lying flat on the map, turned with it, the nearer ones larger)
  { name: 'drops live tilted turn', setup: async (p) => { await p.evaluate(() => window.__map.jumpTo({ center: [17.95, 59.37], zoom: 10, pitch: 55, bearing: 20 })); await sleep(2500); },
    act: p => p.evaluate(() => window.__map.easeTo({ bearing: 60, duration: 1200 })), ms: 1500, frames: 60 },
  // (a lateness filter lit: its pill stays with Rewind open, above the bar, and rides down with a phone's bar going
  // small; it was hidden, Max, 2026-11-29)
  { name: 'rewind play with a filter', files: true, setup: async (p) => { await lateFilter(p); await dayBack(p); await speedTo(p, 2); }, act: p => playClick(p), ms: 1500 },
  { name: 'rewind open with a filter', files: true, setup: async (p) => { await lateFilter(p); await dayShut(p); await toRest(p); await openMenu(p); },
    act: p => p.click('#open-day'), ms: 1500 },
  { name: 'rewind close with a filter', files: true, setup: async (p) => { await lateFilter(p); await dayShut(p); await dayBack(p); }, act: p => fingerTap(p, '#day .day-x'), ms: 1500 },
  // (a picked train the filter hides, close in: its model grey and see-through, playing; it was not drawn at all, Max's
  // phone, 2026-11-30: "Display the train model but as transparent and color less")
  { name: 'rewind picked train under a filter', files: true, setup: async (p) => {
    await lateFilter(p); await dayShut(p); await dayBack(p); await speedTo(p, 2);
    const id = await p.evaluate(() => { const v = window.__day, shown = new Set((window.__last3d ?? []).map(t => t.id)), c = window.__map.getCenter();
      const x = v.at(v.moment, () => true).filter(t => !shown.has(t.id) && (t.speed ?? 0) > 30)
        .sort((a, b) => Math.hypot(a.lon - c.lng, a.lat - c.lat) - Math.hypot(b.lon - c.lng, b.lat - c.lat))[0];
      if (!x) return null;
      window.__map.jumpTo({ center: [x.lon, x.lat], zoom: 14.5 }); window.__dayPick(x.id); return x.id; });
    if (!id) throw new Error('rewind picked train under a filter: no train the filter hides');
    await sleep(2000); }, act: p => playClick(p), ms: 1500 },
  { name: 'rewind speed', files: true, setup: async (p) => { await dayBack(p); await speedTo(p, 1); await playClick(p); await sleep(800); await fingerTap(p, '#day .day-grab'); await sleep(600); }, act: p => speedTo(p, 4), ms: 1200 },
  // (the compact row while it plays: ⌃ brings the whole bar back, a finger drags its thin line through time; Max,
  // 2026-11-27: "Yes"; 2026-11-29: "no way to expand it again", the line didn't scrub)
  { name: 'rewind compact up', files: true, setup: async (p) => { await dayBack(p); await playClick(p); await sleep(1200); }, act: p => fingerTap(p, '#day .day-grab'), ms: 1200 },
  // (the grab line dragged: down, the compact row, up, the whole bar; Max's phone, 2026-11-29)
  { name: 'rewind grab down', files: true, setup: async (p) => { await dayBack(p); await p.evaluate(() => window.__day.expand()); await sleep(400); }, act: async (p) => { const g = await grabOf(p); if (g) await fingerDrag(p, g, { x: g.x, y: g.y + 70 }); }, ms: 1200 },
  { name: 'rewind grab up', files: true, setup: async (p) => { await dayBack(p); await speedTo(p, 1); await p.evaluate(() => { window.__day.play(); window.__day.play(); }); await sleep(600); }, act: async (p) => { const g = await grabOf(p); if (g) await fingerDrag(p, g, { x: g.x, y: g.y - 70 }); }, ms: 1200 },
  { name: 'rewind compact scrub', files: true, setup: async (p) => { await dayBack(p); await playClick(p); await sleep(1200); },
    act: async (p) => { const r = await p.evaluate(() => { const b = document.querySelector('#day .day-mini-track').getBoundingClientRect(), s = window.__day.state(); return { l: b.left, w: b.width, y: b.top + 2, at: (s.T - s.start) / (s.edge - s.start) }; }); await fingerDrag(p, { x: r.l + r.at * r.w, y: r.y }, { x: r.l + r.w * 0.2, y: r.y }, { steps: 20, stepMs: 30 }); }, ms: 1500 },
  { name: 'rewind scrub', files: true, setup: async (p) => { await dayOpen(p); },
    act: async (p) => { const r = await p.evaluate(() => { const b = document.querySelector('#day .day-track').getBoundingClientRect(); return { l: b.left, w: b.width, y: b.top + b.height / 2 }; }); await fingerDrag(p, { x: r.l + r.w - 3, y: r.y }, { x: r.l + r.w * 0.6, y: r.y }, { steps: 20, stepMs: 30 }); }, ms: 1800 },
  // (a chip's page open at live, then a finger back in time on the bar: nothing moves from under the finger; on a phone
  // the page closes and the bar takes the sheet's place as the finger lifts; on a computer the bar stays at the box's top,
  // no search box; Max, 2026-11-30: "scrubbing from live to past time brings back the search bar above, making the whole
  // UI move")
  { name: 'rewind scrub from a page', files: true, setup: async (p) => { await dayOpen(p); await p.evaluate(() => { window.__day.live(); window.__stack.open('stats', { go: true }); }); await sleep(1200); await p.evaluate(() => window.__stack.setLevel(1)); await sleep(1000); },
    act: async (p) => { const r = await p.evaluate(() => { const b = document.querySelector('#day .day-track').getBoundingClientRect(); return { l: b.left, w: b.width, y: b.top + b.height / 2 }; }); await fingerDrag(p, { x: r.l + r.w - 3, y: r.y }, { x: r.l + r.w * 0.6, y: r.y }, { steps: 20, stepMs: 30 }); }, ms: 2200, frames: 70 },
  { name: 'rewind play from a page', files: true, setup: async (p) => { await dayOpen(p); await p.evaluate(() => { window.__day.live(); window.__stack.open('stats', { go: true }); }); await sleep(1200); await p.evaluate(() => window.__stack.setLevel(1)); await sleep(1000); },
    act: p => playClick(p), ms: 1400, frames: 50 },
  // (a phone with Rewind open at Home: a chip's page shows instead of the bar, the bar back as it closes; Max's phone,
  // 2026-11-30: "pressing statistics or the outer pills shows the rewind bar on top. They should display instead of the
  // rewind bar, then appear again when they are dismissed")
  { name: 'rewind chip saved open', files: true, setup: async (p) => { await dayOpen(p); await p.evaluate(() => window.__day.live()); await sleep(800); },
    act: p => fingerTap(p, '#chips [data-chip="saved"]'), ms: 1200, frames: 60 },
  { name: 'rewind chip stats open', files: true, setup: async (p) => { await dayOpen(p); await p.evaluate(() => window.__day.live()); await sleep(800); },
    act: p => fingerTap(p, '#chips [data-chip="stats"]'), ms: 1200, frames: 60 },
  { name: 'rewind chip saved close', files: true, setup: async (p) => { await dayOpen(p); await p.evaluate(() => window.__day.live()); await sleep(600); await fingerTap(p, '#chips [data-chip="saved"]'); await sleep(1500); },
    act: p => p.keyboard.press('Escape'), ms: 1200, frames: 60 },
  { name: 'rewind pause', files: true, setup: async (p) => { await dayBack(p); await playClick(p); await sleep(800); }, act: p => playClick(p), ms: 900 },
  { name: 'rewind follow', files: true, setup: async (p) => { await dayBack(p); p.__dayTrain = await dayTrain(p); }, act: async (p) => { if (p.__dayTrain) await p.mouse.click(p.__dayTrain.x, p.__dayTrain.y); }, ms: 1800 },
  { name: 'rewind follow playing', files: true, setup: async (p) => { await dayPicked(p); await speedTo(p, 2); }, act: p => playClick(p), ms: 1800 },
  // (close in, the 3D train: its bubble beside it, not over it; still while it plays: Max, 2026-11-27, "Following label
  // covers the train", "the label jitter when moving")
  { name: 'rewind follow close', files: true, setup: async (p) => { await dayBack(p); p.__dayTrain = await dayTrain(p, 15.5); }, act: async (p) => { if (p.__dayTrain) await p.mouse.click(p.__dayTrain.x, p.__dayTrain.y); }, ms: 1800 },
  { name: 'rewind follow close playing', files: true, setup: async (p) => { await dayPicked(p, 15.5); await speedTo(p, 1); }, act: p => playClick(p), ms: 2500 },
  { name: 'rewind map tap', files: true, setup: dayPicked, act: clickMap, ms: 900 },
  // (a picked train taken out of its trip, a day back where it hadn't started, and back: it stays picked, its bubble and
  // grey ring at its first stop, the camera there; Max's phone, 2026-11-29: "Should stick around")
  { name: 'rewind pick out of its trip', files: true, setup: async (p) => { await dayPicked(p); p.__dayT = await p.evaluate(() => window.__day.moment); },
    act: p => p.evaluate(() => window.__day.seek(window.__day.state().start + 10 * 60000)), ms: 2500, frames: 60 },
  { name: 'rewind pick back into its trip', files: true, setup: async (p) => { await dayPicked(p); p.__dayT = await p.evaluate(() => window.__day.moment);
    await p.evaluate(() => window.__day.seek(window.__day.state().start + 10 * 60000)); await until(p, () => !window.__day.state().waiting, 8000); await sleep(1200); },
    act: p => p.evaluate(t => window.__day.seek(t), p.__dayT), ms: 2500, frames: 60 },
  { name: 'rewind live with a train', files: true, setup: dayPicked, act: async (p) => { if (await p.evaluate(() => window.__day.compact)) { await fingerTap(p, '#day .day-grab'); await sleep(400); } await fingerTap(p, '#day .day-live'); }, ms: 2200 },
  // (Rewind open at live, a phone: a tap on a train or a station gives Rewind's bubble, no card or page; Max's phone,
  // 2026-11-29: "Rewind mode is total, even if not rewinded yet")
  { name: 'rewind live tap train', files: true, setup: async (p) => { await dayOpen(p); await p.evaluate(() => window.__day.live()); p.__dayTrain = await dayTrain(p); },
    act: async (p) => { if (p.__dayTrain) await p.touchscreen.tap(p.__dayTrain.x, p.__dayTrain.y); }, ms: 1800 },
  // (a train picked at live, 20 min back, then Live: picked and followed throughout, its bubble by it, no card)
  { name: 'rewind live pick, back and live', files: true, setup: async (p) => { await dayOpen(p); await p.evaluate(() => window.__day.live()); const t = await dayTrain(p); if (t) { await p.touchscreen.tap(t.x, t.y); await sleep(1500); }
    await p.evaluate(() => { const s = window.__day.state(); window.__day.seek(s.edge - 20 * 60000); }); await until(p, () => !window.__day.state().waiting, 8000); await sleep(1200); },
    act: p => fingerTap(p, '#day .day-live'), ms: 1800 },
  // (a computer: a train clicked at live opens its own card; 20 min back, the card goes and the train is picked there,
  // its bubble and ring, followed; it was let go, Max's PC, 2026-11-29)
  { name: 'rewind live card, back', files: true, wide: true, setup: async (p) => { await dayOpen(p); await p.evaluate(() => window.__day.live()); await sleep(800);
    // (a train on the live map: at live Rewind's drawn trains carry no speed, dayTrain's test)
    const t = await p.evaluate(async () => {
      const x = (window.__last3d ?? []).find(o => window.__trains.get(o.id)); if (!x) return null;
      window.__map.jumpTo({ center: [x.lon, x.lat], zoom: 12 }); await new Promise(r => setTimeout(r, 1200));
      const n = (window.__last3d ?? []).find(o => o.id === x.id); return n && window.__map.project([n.lon, n.lat]);
    });
    if (t) { await p.mouse.click(t.x, t.y); await sleep(1500); } },
    act: p => p.evaluate(() => { const s = window.__day.state(); window.__day.seek(s.edge - 20 * 60000); }), ms: 2500, frames: 60 },
  { name: 'rewind live tap station', files: true, setup: async (p) => { await dayOpen(p); await p.evaluate(() => { window.__day.live(); window.__map.jumpTo({ center: [18.058, 59.33], zoom: 13 }); }); await sleep(1200);
    p.__st = await p.evaluate(() => { const f = window.__map.queryRenderedFeatures({ layers: ['station-dots'] })[0]; return f && window.__map.project(f.geometry.coordinates); }); },
    act: async (p) => { if (p.__st) await p.touchscreen.tap(p.__st.x, p.__st.y); }, ms: 1200 },
  // (at live with the bar open, one group tapped, then another far from it: the second bubble by its group from its first
  // frame; Max's phone, 2026-11-30: it opened where the last one had been)
  { name: 'rewind live tap group', files: true, setup: async (p) => { await dayOpen(p); await p.evaluate(() => { window.__day.live(); window.__map.jumpTo({ center: [18.06, 59.33], zoom: 10 }); }); await sleep(1500);
    const gs = await p.evaluate(() => window.__map.queryRenderedFeatures({ layers: ['train-labels'] }).filter(f => f.properties.point_count > 1)
      .map(f => window.__map.project(f.geometry.coordinates)).filter(q => q.x > 40 && q.x < innerWidth - 40 && q.y > 80 && q.y < innerHeight * 0.7).map(q => ({ x: q.x, y: q.y })));
    let pair = null;
    for (const a of gs) for (const b of gs) if (!pair || Math.hypot(a.x - b.x, a.y - b.y) > Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y)) pair = [a, b];
    p.__groups = pair;
    if (pair) { await p.mouse.click(pair[0].x, pair[0].y); await sleep(800); } },
    act: async (p) => { if (p.__groups) await p.mouse.click(p.__groups[1].x, p.__groups[1].y); }, ms: 1000 },
  // (trails on, playing, then paused: they stay as they are; Max, 2026-12-05: "a pause should do just that - pause";
  // 2026-11-29 to 12-05 they drew back into their trains in 4 s)
  { name: 'rewind trails pause', files: true, setup: async (p) => { await dayBack(p); await p.evaluate(() => { window.__map.jumpTo({ zoom: 10 }); }); await speedTo(p, 3);
    if (await p.evaluate(() => document.querySelector('#day .day-trails').getAttribute('aria-pressed') !== 'true')) await fingerTap(p, '#day .day-trails');
    await playClick(p); await sleep(2500); }, act: p => playClick(p), ms: 4800, frames: 60 },
  // (the trails at each of the five speeds, 6 s of play from the same moment: the same length and fade at every speed,
  // grown in the first 4 s; Max, 2026-12-04. spread: 12 frames evenly over the 6 s, each with its time; whole: a
  // computer's whole screen)
  ...[1, 10, 60, 180, 600].map((x, i) => ({ name: `rewind trails at each speed ×${x}`, files: true, spread: true, whole: true, frames: 12,
    setup: p => trailsSetup(p, i), act: trailsWatch, ms: 0 })),
  // (the trails in a tilted view close in, over Stockholm C at ×600: many pass behind the camera and are cut there; a
  // trail that comes back in front must be drawn from its own points, no straight line across the view; the review
  // before version 1, r3-7)
  { name: 'rewind trails tilted', files: true, spread: true, whole: true, frames: 12,
    setup: async (p) => { await trailsSetup(p, 4); await p.evaluate(() => window.__map.jumpTo({ center: [18.045, 59.335], zoom: 12.5, pitch: 60, bearing: 30 })); await sleep(2500); },
    act: async (p) => { await playClick(p); await sleep(5000); await playClick(p); }, ms: 300 },
  // (the trails drawing back, whole: the same moment and view as "rewind trails at each speed", 6 s of play at ×60,
  // then the pause and the 5 s after it: the trails shorten from the first frame and are gone at about 4 s, none
  // standing still or jumping. "rewind pause" has the trails off, and "rewind trails pause" shows its first 60 frames
  // only. spread: 30 frames evenly over the 5 s, each with its time)
  { name: 'rewind pause with trails', files: true, spread: true, whole: true, frames: 30,
    setup: async (p) => { await trailsSetup(p, 2); await playClick(p); await sleep(6000); }, act: drawBackWatch, ms: 0 },
  { name: 'rewind close', files: true, setup: async (p) => { await dayBack(p); }, act: p => fingerTap(p, '#day .day-x'), ms: 1200 },
  // (My location abroad: Helsinki, inside the map's limits, and New York, outside them: a note, "You are outside
  // Sweden.", and the map stays; in Sweden, Göteborg: the map flies there as ever; location refused, now or before
  // the page opened: a note that says so. Each part loads the page again: locationSetup)
  ...[['Helsinki', [24.94, 60.17]], ['New York', [-74.0, 40.71]], ['in Sweden', [11.97, 57.71]], ['refused', 'refused'], ['refused before', 'refused before']].map(([word, where]) => (
    { name: `my location abroad ${word}`, spread: true, whole: true, frames: 12, setup: p => locationSetup(p, where), act: locationTap, ms: 0 })),
  // (planned maintenance, src/notice.js; Max, 2026-12-09: its pill above the bar comes (from 24 h before); the work on:
  // the live trains go and the top pill says "maintenance"; past its end, "taking longer"; a tap on it opens Connection,
  // which says the whole of it; the data back: the trains back, the pill gone)
  { name: 'maintenance ahead', whole: true, spread: true, frames: 10, setup: async (p) => { await noticeOff(p); await toRest(p); await sleep(1200); }, act: p => noticeSet(p), ms: 1800, after: noticeOff },
  { name: 'maintenance down', whole: true, spread: true, frames: 10, setup: async (p) => { await toRest(p); await noticeSet(p); await sleep(1500); }, act: p => noticeSet(p, 'down', -0.5), ms: 1800, after: noticeOff },
  { name: 'maintenance late', whole: true, spread: true, frames: 8, setup: noticeDown, act: p => noticeSet(p, 'late', -2), ms: 1500, after: noticeOff },
  { name: 'maintenance tap', setup: noticeDown, act: p => fingerTap(p, '#line [data-ln="notice"] .line-main'), ms: 1500, after: async (p) => { await noticeOff(p); await toRest(p); } },
  { name: 'maintenance over', whole: true, spread: true, frames: 10, setup: noticeDown, act: noticeOff, ms: 2500 },
  // (Connection from the live pill: its first card whole, a computer's Sweden too; Max, 2026-12-09, the card was cut)
  { name: 'connection open', whole: true, setup: async (p) => { await noticeOff(p); await toRest(p); }, act: p => fingerTap(p, '#status'), ms: 1200, after: toRest },
  // (the app told things later, src/app-notes.js; format-lock prep, 2026-12-16: an app older than `min` says "Update
  // Spårat" in a pill that stays and in Connection, with a button; one older than `newest` a closable note; a message
  // from Max, closable; not reaching the site for an hour: "Can't reach Spårat", a tap opens Connection)
  { name: 'app must update', whole: true, spread: true, frames: 8, setup: async (p) => { await appOff(p); await toRest(p); }, act: p => appSet(p, { min: '99.0.0' }), ms: 1500 },
  { name: 'app must update connection', whole: true, setup: async (p) => { await appSet(p, { min: '99.0.0', link: 'https://example.org/' }); await sleep(1200); }, act: p => fingerTap(p, '#status'), ms: 1200, after: async (p) => { await appOff(p); await toRest(p); } },
  { name: 'app newer note', whole: true, spread: true, frames: 8, setup: async (p) => { await appOff(p); await toRest(p); }, act: p => appSet(p, { newest: '99.0.0', msg: appMsg }), ms: 1500 },
  { name: 'app newer close', whole: true, spread: true, frames: 8, setup: async (p) => { await appSet(p, { newest: '99.0.0', msg: appMsg }); await sleep(1200); },
    act: async (p) => { await fingerTap(p, '#line [data-ln="app-newer"] .line-x'); await sleep(600); await fingerTap(p, '#line [data-ln="app-msg"] .line-x'); }, ms: 1500, after: async (p) => { await appOff(p); await toRest(p); } },
  { name: 'app unreachable', whole: true, setup: async (p) => { await appOff(p); await toRest(p); await appSet(p, { link: 'https://example.org/' }); await p.evaluate(() => { window.__unreached = true; }); await sleep(1200); },
    act: p => fingerTap(p, '#line [data-ln="app"] .line-main'), ms: 1500, after: async (p) => { await appOff(p); await toRest(p); } },
  // (Rewind opened while the server is down: at the last moment with trains, not the empty live end (Max, 2026-12-09);
  // the live ones stay hidden; the promise in Connection's words)
  { name: 'maintenance rewind', files: true, whole: true, spread: true, frames: 8, setup: async (p) => { await noticeDown(p); await toRest(p); await openMenu(p); }, act: p => p.click('#open-day'), ms: 6000, after: async (p) => { await p.evaluate(() => window.__day.live()); await noticeOff(p); } },
  // ---- last, in Swedish (inSwedish loads the page again): the ride page, then the scenes that take the page's saved
  // answers away, so nothing may come after them. ----
  // (the ride page: the next stop, its minutes by the card's rule, "≈" for a late train with no expected time)
  // (About's end in Swedish: the credits are written out once per language in index.html)
  { name: 'about end in Swedish', tall: true, spread: true, frames: 12, setup: async (p) => { await inSwedish(p); await aboutOpen(p); }, act: aboutEnd, ms: 1200 },
  { name: 'maintenance down in Swedish', whole: true, spread: true, frames: 8, setup: async (p) => { await inSwedish(p); await toRest(p); await noticeSet(p); await sleep(1500); }, act: p => noticeSet(p, 'down', -0.5), ms: 1500, after: noticeOff },
  { name: 'ride page', setup: async (p) => { await inSwedish(p); p.__id = await guessedTrain(p); }, act: p => p.evaluate(id => window.__stack.open(`ride:${id}`), p.__id), ms: 1800 },
  // (a trip with every stop cancelled: "Inställt", never "Framme")
  { name: 'ride page cancelled trip', setup: async (p) => { await inSwedish(p); await ownTimetable(p); p.__id = await cancelledTrip(p); }, act: p => p.evaluate(id => window.__stack.open(`ride:${id}`), p.__id), ms: 1800 },
  // (before the program runs; the review before version 1, r6-7. Without JavaScript: the start screen says so in both
  // languages, no "Loading…" for ever. Then the page opened anew on a dark phone (the films' browser says dark): every
  // painted frame from the reload on, no light frame before the dark start screen. The second one's setup switches
  // JavaScript on again: it stays right after the first)
  { name: 'cold start without JavaScript', whole: true, spread: true, frames: 6, setup: async () => {},
    act: async (p) => { await p.setJavaScriptEnabled(false); await p.reload({ waitUntil: 'domcontentloaded' }); }, ms: 1800 },
  { name: 'cold start dark', whole: true, frames: 24,
    setup: async (p) => { await p.setJavaScriptEnabled(true); await p.reload({ waitUntil: 'domcontentloaded' }); await until(p, () => Boolean(window.__stack?.top()), 30000); await sleep(2500); },
    act: p => p.reload({ waitUntil: 'domcontentloaded' }), ms: 2500 },
  // (Light chosen in Settings on a dark phone, the page opened anew: light from the first painted frame, no dark start
  // screen until the program comes (index.html's first script reads the stored look as src/settings.js does; the rest
  // of r6-7). setup: Light chosen with Settings' own button, so what is stored is the page's own; after: Auto again,
  // for the scenes that follow and the next size. What it says: what was stored, and that the browser says dark)
  { name: 'cold start light on a dark phone', whole: true, frames: 24,
    setup: async (p) => { await p.setJavaScriptEnabled(true); await lookChosen(p, 'light'); await p.reload({ waitUntil: 'domcontentloaded' }); await until(p, () => Boolean(window.__stack?.top()), 30000); await sleep(2500); },
    act: async (p) => { await p.reload({ waitUntil: 'domcontentloaded' });
      p.__said = await p.evaluate(() => `stored: ${localStorage.getItem('settings')}; the browser says ${matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'}`); },
    ms: 2500, after: async (p) => { await until(p, () => Boolean(window.__stack?.top()), 30000); await lookChosen(p, 'auto'); } },
  // (a card or a board that can't be loaded: one plain sentence in the page's language, no computer text after it;
  // Max, 2026-12-05. The connection cut; a server's bad answer; a station's board)
  { name: 'train card quick route', setup: async (p) => { await inSwedish(p); await ownTimetable(p); p.__id = await slowTrip(p, 200); }, act: p => openKey(p, `train:${p.__id}`), ms: 1200 },
  { name: 'train card slow route', setup: async (p) => { await inSwedish(p); await ownTimetable(p); p.__id = await slowTrip(p, 1200); }, act: p => openKey(p, `train:${p.__id}`), ms: 2000 },
  { name: 'train card load fails', setup: async (p) => { await inSwedish(p); await ownTimetable(p); await failing(p, 'useSavedRoutes', true); p.__id = (await publicTrains(p))[0]; }, act: p => openKey(p, `train:${p.__id}`), ms: 1800 },
  { name: 'train card load fails other', setup: async (p) => { await inSwedish(p); await ownTimetable(p); await failing(p, 'useSavedRoutes', false); p.__id = (await publicTrains(p))[0]; }, act: p => openKey(p, `train:${p.__id}`), ms: 1800 },
  { name: 'station board load fails', setup: async (p) => { await inSwedish(p); await ownTimetable(p); await failing(p, 'useSavedBoards', true); }, act: station, ms: 1800 },
  // (the tracks coming after the disruptions, a slow line: straight stretches first, then along the tracks; the last code
  // review, 2026-12-24, finding 9. The page opened anew with rail-net.json held back; the map on the longest stretch)
  { name: 'disruptions before the tracks', live: true, whole: true, spread: true, frames: 9, setup: async (p) => {
    p.__held = []; p.__hold = true;
    await p.setRequestInterception(true);
    p.on('request', (r) => { if (p.__hold && r.url().includes('rail-net.json')) p.__held.push(r); else r.continue().catch(() => {}); });
    await p.reload({ waitUntil: 'domcontentloaded' });
    await until(p, () => window.__map?.getSource('disruptions')?.serialize().data.features.some(f => f.geometry.type === 'LineString'), 60000);
    p.__at = await p.evaluate(() => {
      const f = window.__map.getSource('disruptions').serialize().data.features.filter(x => x.geometry.type === 'LineString')
        .sort((a, b) => { const l = c => Math.hypot(c.at(-1)[0] - c[0][0], c.at(-1)[1] - c[0][1]); return l(b.geometry.coordinates) - l(a.geometry.coordinates); })[0];
      const a = f.geometry.coordinates[0], b = f.geometry.coordinates.at(-1);
      window.__map.fitBounds([[Math.min(a[0], b[0]), Math.min(a[1], b[1])], [Math.max(a[0], b[0]), Math.max(a[1], b[1])]], { padding: { top: 120, bottom: 260, left: 50, right: 50 }, duration: 0 });
      return { id: f.properties.id, points: f.geometry.coordinates.length };
    });
    await sleep(3000); },
  act: async (p) => { p.__hold = false; for (const r of p.__held) r.continue().catch(() => {}); await sleep(6000);
    const n = await p.evaluate(id => Math.max(...window.__map.getSource('disruptions').serialize().data.features.filter(f => f.properties.id === id && f.geometry.type === 'LineString').map(f => f.geometry.coordinates.length)), p.__at.id);
    p.__said = `the longest stretch: ${p.__at.points} points before the tracks came, ${n} after`; }, ms: 1500, after: async (p) => { await p.setRequestInterception(false).catch(() => {}); } },
  // (the trains themselves moving: 20 s around Stockholm C in the replay's rush hour, the whole screen. Each train glides,
  // no jumps, none backwards, none standing where it should drive; the elastic clock, 2026-12-08, src/trains.js)
  { name: 'trains moving', whole: true, spread: true, frames: 24,
    setup: async (p) => { await toRest(p); await p.evaluate(() => window.__map.jumpTo({ center: [18.055, 59.327], zoom: 14, bearing: 0, pitch: 0 })); await sleep(3000); },
    act: async () => {}, ms: 20000 },
];

const browser = await launch();
const made = [];
try {
  for (const [size, view] of Object.entries(SIZES)) {
    if (opt('--size') && opt('--size') !== size) continue;
    const page = await browser.newPage();
    await page.setViewport(view);
    await page.goto(address({ ...(args.includes('--live') ? {} : FILES ? { files: FILES } : { replay: REPLAY ?? CARD_HOUR }), view: '13/59.33/18.06' }), { waitUntil: 'domcontentloaded' });
    await until(page, () => Boolean(window.__stack?.top()), 30000);
    // (--live: today's trains, for what a replay lacks: Störningar's chip waits for the disruptions)
    if (args.includes('--live')) await until(page, () => Boolean(document.querySelector('#chips [data-chip="dislist"]')), 60000);
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
    await sleep(3000);
    const cdp = await page.createCDPSession();
    if (SLOW > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: SLOW });
    for (const sc of SCENES) {
      if (ONLY && !sc.name.includes(ONLY)) continue;
      if (sc.live && !args.includes('--live') && !FILES) continue;   // (Störningar: only with today's trains)
      if (sc.files && !FILES) continue;   // (Rewind: only with the fetcher's files)
      if (sc.wide && size !== 'pc') continue;   // (a computer's only)
      if (sc.touch && size !== 'phone') continue;   // (a phone's only: fingers)
      if ((sc.only ?? null) !== FIXTURE) continue;   // (a fixture's scenes: only on it, and only they there)
      await sc.setup(page);
      page.__said = null;
      await sleep(400);
      const frames = [];
      const on = async (f) => { frames.push({ t: f.metadata.timestamp, data: f.data }); await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); };
      cdp.on('Page.screencastFrame', on);
      await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80, everyNthFrame: 1 });
      await sleep(150);
      const t0 = Date.now() / 1000;
      await sc.act(page);
      await sleep((sc.ms ?? 900) * SLOW);
      await cdp.send('Page.stopScreencast');
      cdp.off('Page.screencastFrame', on);
      if (sc.after) await sc.after(page);   // (what the scene changed for good, put back: a stored setting)
      const shown = frames.filter(f => f.t >= t0 - 0.03);
      // (the frames up to the last one that differs, at most 40: the rest is the same still picture)
      let last = shown.length - 1;
      while (last > 0 && shown[last].data === shown[last - 1].data) last--;
      const most = sc.frames ?? 40;
      const keep = sc.spread && shown.length > most ? Array.from({ length: most }, (_, i) => shown[Math.round(i * (shown.length - 1) / (most - 1))]) : shown.slice(0, Math.min(last + 2, most));
      const said = page.__said ? String(page.__said).replace(/[<&]/g, '') : '';
      const part = size === 'phone' && PART ? PART : null;
      const whole = size === 'pc' && sc.whole;   // (a computer's whole screen, three a row: a scene of the map, not of the sheet's corner)
      const cols = whole ? 3 : size === 'pc' ? 4 : part ? 3 : 6, cw = whole ? 620 : size === 'pc' ? 460 : part ? 520 : 260, full = Math.round(cw * view.height / view.width);
      const ch = whole ? full : size === 'pc' ? (sc.tall ? Math.round(920 * view.height / view.width) : 300) : part ? Math.round(full * (part[1] - part[0])) : full, lift = part ? Math.round(full * part[0]) : 0;
      const html = `<body style="margin:0;padding:10px;background:#fff;font:600 15px 'Segoe UI',sans-serif;width:${cols * (cw + 6)}px">
        <div style="font:800 26px 'Segoe UI',sans-serif;margin-bottom:6px">${size === 'pc' ? 'Computer' : 'Phone'}: ${sc.name}</div>
        ${said ? `<div style="margin-bottom:6px">${said}</div>` : ''}
        <div style="color:#57606a;margin-bottom:8px">${sc.spread ? `${keep.length} of the ${shown.length} painted frames, evenly spread, each with its time after the move's start` : 'every painted frame, numbered (about 16 ms apart when the PC keeps up)'}; ${args.includes('--live') ? 'live' : FILES ? "the fetcher's files" : REPLAY ? `replay ${REPLAY}` : 'replay 17 Nov 15:00'}${size === 'pc' && !whole ? (sc.tall ? '; the sheet\'s side of the screen' : '; the sheet\'s corner of the screen') : ''}</div>
        <div style="display:grid;grid-template-columns:repeat(${cols},${cw}px);gap:6px">${keep.map((f, i) => `<div><div>${sc.spread ? `${Math.max(0, f.t - t0).toFixed(1)} s` : i + 1}</div><div style="width:${cw}px;height:${ch}px;overflow:hidden;border:2px solid #1b1f24;border-radius:4px"><img style="display:block;width:${size === 'pc' && !whole ? 920 : cw}px;margin-top:-${lift}px" src="data:image/jpeg;base64,${f.data}"></div></div>`).join('')}</div></body>`;
      const sheet = await browser.newPage();
      await sheet.setViewport({ width: cols * (cw + 6) + 20, height: 400 });
      await sheet.setContent(html);
      const file = `${OUT}/${size}${SLOW > 1 ? ` slow${SLOW}` : ''}${part ? ` part ${part.join('-')}` : ''} ${sc.name.replace(/[^\p{L}\p{N} →-]/gu, '')}.png`;
      await sheet.screenshot({ path: file, fullPage: true });
      await sheet.close();
      made.push(`${file} (${keep.length} frames)${said ? `: ${said}` : ''}`);
    }
    await page.close();
  }
} finally { await browser.close(); }
console.log(made.join('\n'));
