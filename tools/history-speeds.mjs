// Trains too fast in Rewind (TODO 86, 2026-12-02): every piece between two history points where Rewind's own code
// (src/day-trains.js placeOf, its v) moves a train faster than a limit on the screen, with its cause. Node only: the
// day's history files from the site (or BASE=), the rail network (public/rail-net.json).
//   node tools/history-speeds.mjs [--hours 24] [--limit 215] [--src <another day-trains.js>] [--show 20]
// Causes, from the two points as reported: "point" (the straight line between them is already too fast: a train
// without GPS whose report times put two places too close in time), "way" (only the way along the rails is), "curve"
// (the piece's own pace is fine; the gentle speed change between pieces overshoots). The 2026-12-02 day: 781 pieces
// over 250 km/h (323 point, 28 way, 430 curve), almost all trains without GPS.
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = new URL('../', import.meta.url);
const BASE = process.env.BASE ?? 'https://sparat.rangner.com/data/';
const HOURS = Number(arg('hours', 24)), LIMIT = Number(arg('limit', 215)), SHOW = Number(arg('show', 20));
const { netFromJSON } = await import(new URL('src/rail-net.js', ROOT).href);
const { HISTORY_MS, historyOf } = await import(new URL('src/live-file.js', ROOT).href);
const src = arg('src') ? pathToFileURL(arg('src')).href : new URL('src/day-trains.js', ROOT).href;
const { createDayTrains } = await import(src);
const net = netFromJSON(JSON.parse(readFileSync(fileURLToPath(new URL('public/rail-net.json', ROOT)), 'utf8')));
const day = createDayTrains({ net });
const R = Math.PI / 180, MAX_GAP_MS = 10 * 60000;
const metres = (a, b) => { const kx = Math.cos(((a.lat + b.lat) / 2) * R); return Math.hypot((b.lon - a.lon) * kx, b.lat - a.lat) * R * 6371000; };

// The files, one per 15 minutes back HOURS from now; the points as reported kept apart for the causes.
const now = Date.now(), trains = new Map();
let files = 0, missed = 0;
// (asked again up to three times: one after another, a run got 12-18 of the day's 96 files though the site has all)
const get = async (url) => { for (let k = 0; k < 4; k++) { const r = await fetch(url).catch(() => null); if (r?.ok) return r.json(); if (r?.status === 404) return null; await new Promise(ok => setTimeout(ok, 500 * (k + 1))); } missed++; return null; };
for (let s = Math.floor(now / HISTORY_MS) - Math.round(HOURS * 4); s < Math.floor(now / HISTORY_MS); s++) {
  const f = await get(`${BASE}history-${s}.json`);
  if (!f) continue;
  files++;
  day.add(f);
  for (const row of f.trains) {
    const h = historyOf(row, f.t);
    const tr = trains.get(h.id) ?? { id: h.id, number: h.number, points: [] };
    trains.set(h.id, tr);
    tr.points.push(...h.points);
  }
}

let pieces = 0, worst = 0;
const finds = [];
for (const tr of trains.values()) {
  const pts = tr.points.sort((a, b) => a.time - b.time).filter((p, i, l) => !i || p.time !== l[i - 1].time);
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], dt = (b.time - a.time) / 1000;
    if (dt <= 0 || dt * 1000 > MAX_GAP_MS) continue;
    pieces++;
    // Rewind's speed on the screen across the piece (and a little either side: a piece moved in time shows there).
    let peak = 0;
    for (let u = -0.2; u <= 1.2; u += 0.05) { const p = day.placeOf(tr.id, a.time + u * dt * 1000); if (p) peak = Math.max(peak, p.v * 3.6); }
    worst = Math.max(worst, peak);
    if (peak <= LIMIT) continue;
    const straight = metres(a, b) / dt * 3.6;
    finds.push({ cause: straight > LIMIT ? 'point' : 'way/curve', id: tr.id, number: tr.number,
      at: new Date(a.time).toLocaleTimeString('sv-SE', { timeZone: 'Europe/Stockholm' }), dt, km: +(metres(a, b) / 1000).toFixed(2),
      straight: Math.round(straight), peak: Math.round(peak), reported: [a.speed, b.speed] });
  }
}
console.log(`${files} files${missed ? ` (${missed} not read)` : ""}, ${trains.size} trains, ${pieces} pieces; faster than ${LIMIT} km/h on the screen: ${finds.length} (the fastest ${Math.round(worst)} km/h)`);
const by = {}; for (const f of finds) by[f.cause] = (by[f.cause] ?? 0) + 1;
if (finds.length) console.log('by cause', by, 'trains', new Set(finds.map(f => f.id)).size);
for (const f of finds.sort((a, b) => b.peak - a.peak).slice(0, SHOW)) console.log(JSON.stringify(f));
process.exitCode = finds.length ? 1 : 0;
