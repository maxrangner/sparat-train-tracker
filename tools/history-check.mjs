// The day's history files (build plan part 4, 2026-11-22), offline, a few seconds:
//   - a recording (19 Nov, late evening) through the fetcher's memory (fetcher/state.mjs sampleHistory) and files
//     (fetcher/files.mjs buildHistory), packed as JSON and read back (src/live-file.js historyOf): every train's every
//     point unchanged, every train the recording had on the map in the files;
//   - slot names, and how long the files are kept (a day after the slot ends, 2026-11-27: a rolling day): around
//     midnight, the 23- and 25-hour days, in Swedish time and with the computer in UTC and in New York; the shelf
//     (fetcher/files.mjs) lets go of a file only then;
//   - a train's trip ends (start, end: fetcher/timetable.mjs ends, sampled by fetcher/state.mjs) read back; an older
//     row without them reads as null; the day's overview (daysum) counts each slot as the page's bars do; Rewind's
//     timeline labels (src/day-ticks.js): Yesterday, the hours, Today at Swedish midnight, now;
//   - the page's reader (src/files-source.js history()) on a pretend site: every slot asked by its name, a missing one
//     a gap (rows null), the slot running now not asked;
//   - src/day-trains.js: a train between its two points (its speed changing gently, from standing at its first), standing at its last point, gone after
//     its slot, nothing in a gap; on the recording's files every train placed within its two points;
//   - a restart of the fetcher (fetcher/history.mjs, 2026-12-05): stopped mid-quarter and started again, the quarter's
//     file and the day's overview are those of a fetcher never stopped; stopped over a quarter's end, that quarter
//     goes out with what it had; how many quarters have no file (the monitor's daily mail); a kept file of no use.
// Run: node tools/history-check.mjs     exit code 0: all hold; 1: one failed
import { gzipSync } from 'node:zlib';
import { mkdtempSync, rmSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { historyOf, historyRow, historyName, historySlot, historyUntil, historyCounts, daySumOf, HISTORY_MS, HISTORY_EVERY_MS, FORMAT } from '../src/live-file.js';
import { createState } from '../fetcher/state.mjs';
import { buildHistory, buildDaySum, createShelf } from '../fetcher/files.mjs';
import { createHistory, KEPT_NAME } from '../fetcher/history.mjs';
import { createTimetable } from '../fetcher/timetable.mjs';
import { ticksFor } from '../src/day-ticks.js';
import { startFilesSource } from '../src/files-source.js';
import { createDayTrains } from '../src/day-trains.js';
import { eventsOf, play } from './lib/history-play.mjs';

let failed = 0;
const ok = (good, what) => { console.log(`${good ? 'ok  ' : 'FAIL'} ${what}`); if (!good) failed++; };
const wait = ms => new Promise(r => setTimeout(r, ms));
const T0 = Date.now();

// ---------- 1. a recording through the fetcher's memory and files, read back ----------
const REC = '2026-11-19T22-28-02-750Z';
const events = eventsOf(REC);
const files = [];
if (!events.length) ok(false, `the recording data/positions-${REC}.jsonl is here`);
else {
  const state = createState();
  const shown = new Set();   // trains on the map at some sample (not gone)
  let back = 0, differ = 0, points = 0, bytes = 0;
  play(state, events, {
    every: HISTORY_EVERY_MS,
    // Every train the live file shows at a sample (fetcher/state.mjs trains, not gone) must be in a file.
    onSample(t) { for (const r of state.trains(t)) if (!r.gone) shown.add(r.id); },
    onSlot(slot, list) {
      if (!list.length) return;
      const f = buildHistory(slot, list);
      const json = JSON.stringify(f), read = JSON.parse(json);
      bytes += gzipSync(json).length;
      files.push(read);
      read.trains.forEach((row, i) => {
        back++; points += list[i].points.length;
        if (!isDeepStrictEqual(historyOf(row, read.t), list[i])) { if (differ++ < 3) console.log('  differs:', JSON.stringify(list[i]).slice(0, 200), JSON.stringify(historyOf(row, read.t)).slice(0, 200)); }
      });
      if (read.t !== slot * HISTORY_MS || read.slot !== slot || read.v !== FORMAT || read.kind !== 'history') differ++;
    },
  });
  const inFiles = new Set(files.flatMap(f => f.trains.map(r => r[0])));
  const missing = [...shown].filter(id => !inFiles.has(id));
  ok(back > 0 && differ === 0, `a recording's slots read back unchanged: ${back - differ}/${back} trains, ${points} points, ${files.length} files, ${(bytes / 1024).toFixed(0)} kB packed`);
  ok(missing.length === 0 && shown.size > 100, `every train on the map is in the files: ${shown.size - missing.length}/${shown.size}${missing.length ? ` (missing ${missing.slice(0, 5).join(', ')})` : ''}`);
  const companies = files.flatMap(f => f.trains).filter(r => r[2]).length, lates = files.flatMap(f => f.trains.flatMap(r => r[10])).filter(x => x !== null).length;
  ok(companies > 0.8 * back && lates > 0, `company and lateness kept: company on ${companies}/${back} rows, ${lates} points with lateness`);
}

// ---------- 2. names and keep times ----------
const Z = s => Date.parse(s);
const keepCases = [
  // [slot start (UTC), kept until (UTC), what]
  ['2026-11-22T22:45:00Z', '2026-11-23T23:00:00Z', '23:45 kept until 00:00 the next night (a day after its end)'],
  ['2026-11-22T23:00:00Z', '2026-11-23T23:15:00Z', 'midnight (00:00) kept until 00:15 the next night'],
  ['2026-11-22T11:00:00Z', '2026-11-23T11:15:00Z', 'midday kept until 12:15 the next day'],
  ['2026-10-24T22:00:00Z', '2026-10-25T22:15:00Z', 'the 25-hour day (25 Oct 2026) from its midnight: 24 real hours after its end'],
  ['2026-10-25T22:45:00Z', '2026-10-26T23:00:00Z', 'the 25-hour day, 23:45'],
  ['2026-03-28T23:00:00Z', '2026-03-29T23:15:00Z', 'the 23-hour day (29 Mar 2026) from its midnight: 24 real hours after its end'],
  ['2026-07-01T21:45:00Z', '2026-07-02T22:00:00Z', 'summer time, 23:45'],
];
for (const tz of [null, 'UTC', 'America/New_York']) {
  const was = process.env.TZ;
  if (tz) process.env.TZ = tz;
  const bad = keepCases.filter(([s, u]) => historyUntil(Z(s)) !== Z(u));
  ok(bad.length === 0, `keep times${tz ? ` (computer in ${tz})` : ''}: ${keepCases.length - bad.length}/${keepCases.length}${bad.length ? ` wrong: ${bad.map(b => `${b[2]} -> ${new Date(historyUntil(Z(b[0]))).toISOString()}`).join('; ')}` : ''}`);
  if (tz) { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; }
}
{
  const t = Z('2026-11-22T15:07:31Z');
  const slot = historySlot(t);
  ok(slot * HISTORY_MS === Z('2026-11-22T15:00:00Z') && historyName(slot) === `history-${slot}.json` && historySlot(slot * HISTORY_MS) === slot && historySlot(slot * HISTORY_MS - 1) === slot - 1,
    `slot names from the clock: 16:07:31 is ${historyName(slot)}, starting 16:00:00`);
  // The shelf lets go of a history file at its keep time, not before (the newest of a kind is always kept: two made).
  const gone = [];
  const shelf = createShelf({ onRemove: n => gone.push(n) });
  const a = Z('2026-11-22T22:45:00Z'), b = a + HISTORY_MS;
  const na = shelf.put('history', a, { a: 1 }), nb = shelf.put('history', b, { b: 1 });
  shelf.sweep(Z('2026-11-23T23:00:00Z'));
  const keptADay = !gone.length;
  shelf.sweep(Z('2026-11-23T23:00:01Z'));
  ok(na === historyName(historySlot(a)) && nb !== na && keptADay && gone.join() === na && shelf.get(nb), `the shelf keeps 23:45's file a day after its end, then lets go (${gone.join(', ') || 'nothing'})`);
}

// ---------- 2b. a trip's ends, and the day's overview ----------
{
  const loc = sig => [{ LocationName: sig, Priority: 1, Order: 0 }];
  const row = (op, sig, at, from, to) => ({ OperationalTrainNumber: op, AdvertisedTrainIdent: op, ScheduledDepartureDateTime: '2026-11-22T00:00:00.000+01:00',
    LocationSignature: sig, ActivityType: 'Avgang', Advertised: true, AdvertisedTimeAtLocation: at, ...(from ? { FromLocation: loc(from) } : {}), ...(to ? { ToLocation: loc(to) } : {}) });
  const tt = createTimetable({ log() {}, seed: { days: ['2026-11-22'], rows: [
    row('42', 'Mra', '2026-11-22T08:00:00.000+01:00', 'Mra', 'Cst'), row('42', 'Bl', '2026-11-22T09:00:00.000+01:00', 'Mra', 'Cst'),
    row('7', 'G', '2026-11-22T08:00:00.000+01:00', null, null)] } });
  const e42 = tt.ends('42/2026-11-22'), e7 = tt.ends('7/2026-11-22'), none = tt.ends('42/2026-11-21');
  ok(e42?.start === 'Mra' && e42?.end === 'Cst' && e7?.start === null && e7?.end === null && none === null,
    `the timetable's trip ends by train id (42: ${e42?.start} → ${e42?.end}; no ends: null; another day: ${none})`);
  tt.stop();
  // sampled into the history and read back; an older row (11 positions) reads as no ends
  const st = createState(), t = Z('2026-11-22T08:05:00Z');
  st.addRecords([{ id: '42/2026-11-22', number: '42', lon: 18, lat: 59, speed: 80, bearing: 0, time: t - 2000 }], t);
  st.sampleHistory(t, id => tt.ends(id));
  const [tr] = st.takeHistory(historySlot(t)), f = buildHistory(historySlot(t), [tr]);
  const h = historyOf(JSON.parse(JSON.stringify(f)).trains[0], f.t), old = historyOf(f.trains[0].slice(0, 11), f.t);
  ok(tr.start === 'Mra' && tr.end === 'Cst' && h.start === 'Mra' && h.end === 'Cst' && f.trains[0].length === 13 && old.start === null && old.end === null,
    `a train's ends at the row's end (positions 11, 12: ${h.start} → ${h.end}); an older row without them: ${old.start}, ${old.end}`);
  // the overview: every slot's counts as the bars count them, read back by the page's reader
  const rows = [[0, 0, 0, 0, 0, [], [], [], [], [], [1, null]], [0, 0, 0, 0, 0, [], [], [], [], [], [4]], [0, 0, 0, 0, 0, [], [], [], [], [], [9, 12]], [0, 0, 0, 0, 0, [], [], [], [], [], [null]]];
  const c = historyCounts(rows);
  const sum = JSON.parse(JSON.stringify(buildDaySum(t, new Map([[101, c], [100, [2, 1, 1, 0, 0]]])))), back = daySumOf(sum);
  ok(c.join() === '4,1,1,1,1' && sum.kind === 'daysum' && sum.slots[0][0] === 100 && back.get(101)?.n === 4 && back.get(101)?.c.late === 1 && back.get(100)?.c.some === 1,
    `the day's overview: a slot's trains by lateness (${c.join(' ')}), slots in order, read back`);
}

// ---------- 2c. Rewind's timeline labels (src/day-ticks.js) ----------
{
  const words = { yesterday: 'Igår', today: 'Idag', now: 'nu' }, show = r => r.ticks.map(t => t.text).join(' ');
  const day = ticksFor(Z('2026-11-26T11:40:00Z'), Z('2026-11-27T11:40:00Z'), 300, words);   // a phone: 300 px for 24 h
  const mid = (Z('2026-11-26T23:00:00Z') - Z('2026-11-26T11:40:00Z')) / 864e5 * 300;
  ok(show(day) === 'Igår 18 21 Idag 03 06 09 nu' && Math.abs(day.midnight - mid) < 0.01, `24 h on a phone: ${show(day)}, midnight at ${day.midnight?.toFixed(1)} px`);
  const short = ticksFor(Z('2026-11-27T10:15:00Z'), Z('2026-11-27T11:40:00Z'), 300, words);
  ok(short.midnight === null && !show(short).includes('Igår') && show(short).startsWith('12') && show(short).endsWith('nu'), `a morning's hour and a half: ${show(short)}, no midnight`);
  // (midnight by "now": "Today" gives way, its line stays; by the start: "Yesterday" gives way; review 2026-11-28)
  const lateEnd = ticksFor(Z('2026-11-26T23:30:00Z'), Z('2026-11-27T23:30:00Z'), 300, words);   // 00:30 Swedish
  const earlyEnd = ticksFor(Z('2026-11-26T20:00:00Z'), Z('2026-11-27T20:00:00Z'), 300, words);  // 21:00 Swedish
  ok(!show(lateEnd).includes('Idag') && lateEnd.midnight !== null && show(lateEnd).endsWith('nu') && !show(earlyEnd).includes('Igår') && show(earlyEnd).includes('Idag'),
    `midnight near an end: ${show(lateEnd)} | ${show(earlyEnd)}`);
  const summer = ticksFor(Z('2026-07-01T10:00:00Z'), Z('2026-07-02T10:00:00Z'), 300, words);
  const at = summer.ticks.find(t => t.kind === 'today');
  ok(at && Math.abs(at.x - (Z('2026-07-01T22:00:00Z') - Z('2026-07-01T10:00:00Z')) / 864e5 * 300) < 0.01, `summer time: "Idag" at Swedish midnight (${at?.x.toFixed(1)} px)`);
  // (Max, 2026-11-28: midnight just after the ribbon's start printed "Igår" on "Idag"; just before "nu" the same)
  const early = ticksFor(Z('2026-11-26T22:40:00Z'), Z('2026-11-27T18:20:00Z'), 300, words);
  ok(early.midnight !== null && !show(early).includes('Igår') && show(early).startsWith('Idag'), `midnight just after the start: ${show(early)} (no "Igår" on "Idag")`);
  const late = ticksFor(Z('2026-11-26T00:30:00Z'), Z('2026-11-26T23:40:00Z'), 300, words);
  ok(late.midnight !== null && late.midnight > 280 && !show(late).includes('Idag') && show(late).startsWith('Igår') && show(late).endsWith('nu'), `midnight just before now: ${show(late)}, its line at ${late.midnight?.toFixed(1)} px`);
  // (Max's question 7, 2026-11-29: in English at 11:16 "15" stood on "Yesterday": every 10 minutes of a day, both
  // languages, no hour's label (about 7 px a letter, centred) within the day word and 6 px)
  const touching = [];
  for (const w of [words, { yesterday: 'Yesterday', today: 'Today', now: 'now' }]) {
    for (let m = 0; m < 24 * 60; m += 10) {
      const t1 = Z('2026-11-27T00:00:00Z') + m * 60000, r = ticksFor(t1 - 864e5, t1, 297, w);
      const y = r.ticks.find(t => t.kind === 'yesterday');
      if (!y) continue;
      const hit = r.ticks.find(t => t.kind === 'hour' && t.x - t.text.length * 7 / 2 < w.yesterday.length * 7 + 6);
      if (hit) touching.push(`${w.yesterday} ${new Date(t1).toISOString().slice(11, 16)}Z: ${hit.text} at ${hit.x.toFixed(0)} px`);
    }
  }
  ok(!touching.length, `no hour label on the day word over a whole day, both languages${touching.length ? `: ${touching.slice(0, 4).join('; ')}` : ''}`);
}

// ---------- 3. the page's reader ----------
{
  const realFetch = globalThis.fetch;
  const now = Date.now(), done = historySlot(now) - 1;
  const have = new Set([done - 3, done - 1, done]);   // done - 2 missing: a gap
  const asked = [];
  globalThis.fetch = async (url) => {
    const name = String(url).split('/').pop();
    asked.push(name);
    const m = /^history-(\d+)\.json$/.exec(name);
    const slot = m && Number(m[1]);
    const body = m && have.has(slot) ? { v: FORMAT, t: slot * HISTORY_MS, kind: 'history', slot, every: HISTORY_EVERY_MS,
      trains: [historyRow({ id: '1/2026-11-22', number: '1', brand: 'SJ', from: slot * HISTORY_MS, until: slot * HISTORY_MS + 60000,
        points: [{ time: slot * HISTORY_MS, lon: 18, lat: 59, speed: 0, bearing: 0, late: 0 }] }, slot * HISTORY_MS)] } : null;
    return { ok: Boolean(body), status: body ? 200 : 404, headers: { get: () => null }, json: async () => body };
  };
  const src = startFilesSource('http://site/', { onRecords() {}, onStatus() {}, onPassings() {}, onPlanned() {}, onStations() {}, onFile() {} });
  try {
    const h = await src.history((done - 3) * HISTORY_MS, now);
    const got = h.slots.map(s => `${s.slot - done}:${s.rows ? s.rows.length : 'gap'}`).join(' ');
    ok(got === '-3:1 -2:gap -1:1 0:1' && h.upTo === (done + 1) * HISTORY_MS && !asked.includes(historyName(done + 1)),
      `the reader: three files and a gap, the slot running now not asked (${got})`);
    const histAsked = () => asked.filter(n => n.startsWith('history-')).length, again = histAsked();
    await src.history((done - 3) * HISTORY_MS, now);
    ok(histAsked() === again, `the reader keeps the files it has, and asks a gap again only after a wait (${histAsked() - again} asked again)`);
    ok(src.sizes().history === 3 && src.sizes().cache === 0, `the day's files in their own store (${src.sizes().history} there, ${src.sizes().cache} in the live page's)`);
    const day = createDayTrains();
    for (const s of h.slots) day.add(s);
    ok(day.slots.length === 3, `day-trains takes the reader's slots, skips the gap (${day.slots.length} slots)`);
  } finally { src(); globalThis.fetch = realFetch; }
}

// ---------- 4. day-trains ----------
{
  const t = Z('2026-11-22T15:00:00Z'), slot = historySlot(t);
  const tr = { id: '42/2026-11-22', number: '42', brand: 'SJ Snabbtåg', start: 'Mra', end: 'Cst', from: t, until: t + 3 * 60000, points: [
    { time: t + 10000, lon: 18.0, lat: 59.0, speed: 100, bearing: 0, late: 2 },
    { time: t + 70000, lon: 18.0, lat: 59.01, speed: 120, bearing: 0, late: 2 },
    { time: t + 130000, lon: 18.02, lat: 59.01, speed: 0, bearing: 90, late: 3 }] };
  const day = createDayTrains();
  day.add(buildHistory(slot, [tr]));
  day.add(buildHistory(slot + 2, [{ ...tr, from: t + 2 * HISTORY_MS, until: t + 2 * HISTORY_MS, points: [{ time: t + 2 * HISTORY_MS, lon: 18.1, lat: 59.1, speed: 0, bearing: 0, late: 1 }] }]));
  const mid = day.placeOf('42/2026-11-22', t + 40000), still = day.placeOf('42/2026-11-22', t + 200000), before = day.placeOf('42/2026-11-22', t + 1000);
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  // (between its points at half time, not half-way: since 2026-11-29 it sets off gently from its first point, where it
  // stood, faster than its even pace by then)
  ok(mid && mid.lat > 59.002 && mid.lat < 59.005 && near(mid.lon, 18) && near(mid.bearing, 0) && mid.v > 18.6 && mid.v < 37 && mid.number === '42' && mid.brand === 'SJ Snabbtåg' && mid.late === 2 && mid.start === 'Mra' && mid.end === 'Cst',
    `between its points at half time, its number, company, lateness, ends and pace (${mid && `${mid.lat.toFixed(4)}, ${mid.v.toFixed(1)} m/s`})`);
  ok(still && still.lon === 18.02 && still.v === 0 && before?.lat === 59.0, 'standing at its last point after it, at its first before it');
  ok(day.placeOf('42/2026-11-22', t + 3 * 60000 + HISTORY_EVERY_MS + 1000) === null, 'off the map after its slot says it was');
  ok(day.at(t + HISTORY_MS + 300000).length === 0, 'nothing in a gap (no file)');
  const back = day.placeOf('42/2026-11-22', t + 2 * HISTORY_MS + 5000);
  ok(back && back.lon === 18.1, 'back in the slot after the gap, at its new point');
  // its trip so far (Rewind's line): the points up to T, the last piece to its place then
  const trail = day.trailOf('42/2026-11-22', t + 100000), line = trail[0] ?? [], end = line.at(-1);
  ok(trail.length === 1 && line.length === 3 && line[0][1] === 59.0 && line[1][1] === 59.01 && end && end[0] > 18.005 && end[0] < 18.02 && end[1] === 59.01,
    `the trip so far at 1:40: ${JSON.stringify(trail)}`);
  // (Max's question 8, 2026-11-29: the speed changed at once at each point, 173 to 99 km/h in a frame) at its points
  // exactly at their times; its speed the same just before and just after a point; never backwards; the trail's end
  // where the train is
  const at = ms => day.placeOf('42/2026-11-22', t + ms);
  const p1 = at(70000), vIn = at(69900).v, vOut = at(70100).v;
  let back2 = false, prev = -Infinity;
  for (let ms = 10000; ms <= 130000; ms += 500) { const q = at(ms), s = (q.lat - 59) * 111195 + (q.lon - 18) * 111195 * Math.cos(59.01 * Math.PI / 180); if (s < prev - 1e-6) back2 = true; prev = s; }
  const head = day.trailOf('42/2026-11-22', t + 100000)[0]?.at(-1), here = at(100000);
  ok(p1.lat === 59.01 && p1.lon === 18.0 && Math.abs(vIn - vOut) < 0.05 && !back2 && head && Math.abs(head[0] - here.lon) < 1e-9 && Math.abs(head[1] - here.lat) < 1e-9,
    `the speed changes gently: at its point at its time (${p1.lat}, ${p1.lon}), ${vIn.toFixed(2)} m/s just before it and ${vOut.toFixed(2)} just after, ${back2 ? 'backwards somewhere' : 'never backwards'}, the trail ending at the train`);
  const keys = Object.keys(mid).sort().join();
  ok(['id', 'lon', 'lat', 'bearing', 'syncing', 'stale', 'v', 'extra'].every(k => k in mid), `the shape of src/trains.js placedAt (${keys})`);
}
if (files.length) {
  // Every train on the recording's files, at a moment between two of its points as drawn (their times may be moved by
  // Rewind's top speed, src/day-trains.js TOP, 2026-12-02): inside their box (straight); every point drawn, each
  // report's once, in its order.
  const day = createDayTrains();
  for (const f of files) day.add(f);
  let n = 0, out = 0, moved = 0, lost = 0;
  const ids = new Set(files.flatMap(f => f.trains.map(row => historyOf(row, f.t).id)));
  for (const id of ids) {
    const pts = day.pointsOf(id);
    const reports = new Set(files.flatMap(f => f.trains.map(row => historyOf(row, f.t)).filter(h => h.id === id).flatMap(h => h.points.map(p => p.time))));
    if (pts.length !== reports.size || pts.some(p => !reports.has(p.t0))) lost++;
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1];
      if (a.time !== a.t0) moved++;
      if (b.t0 - a.t0 > 10 * 60000) continue;
      if (!(b.time > a.time)) { if (out++ < 2) console.log(`  out of order: ${id} at ${new Date(a.t0).toISOString()}`); continue; }
      const T = (a.time + b.time) / 2, p = day.placeOf(id, T);
      // (a first point moved earlier than the train's first file: before that the train isn't on the map, rightly)
      if (!p && T < pts[0].t0) continue;
      n++;
      const inBox = p && p.lon >= Math.min(a.lon, b.lon) - 1e-9 && p.lon <= Math.max(a.lon, b.lon) + 1e-9 && p.lat >= Math.min(a.lat, b.lat) - 1e-9 && p.lat <= Math.max(a.lat, b.lat) + 1e-9;
      if (!inBox && out++ < 2) console.log(`  outside: ${id} between ${new Date(a.time).toISOString()} and ${new Date(b.time).toISOString()}: ${JSON.stringify(p)}`);
    }
  }
  const T = files[1]?.t ?? files[0].t, frame = performance.now(), list = day.at(T + 30000), ms = performance.now() - frame;
  ok(n > 1000 && out === 0 && lost === 0, `the recording's trains placed between their two points as drawn: ${n - out}/${n} (${moved} points moved by the top speed; trains missing a point: ${lost}); a frame of ${list.length} trains ${ms.toFixed(2)} ms`);
}
// ---------- 5. over a restart of the fetcher (fetcher/history.mjs) ----------
// 2026-12-05, v1 review r7-10 (Codex's point 16): the samples of the quarter being gathered and the day's overview were
// in memory only, so every restart lost the quarter so far (its file began at the restart) and the overview's bars
// from before. Now they are kept in the fetcher's state folder after each sample and read at the start. Here: pretend
// trains reporting every 20 s, the fetcher's own memory, shelf and history code, the clock stepped by hand (a live file
// every 5 s), the kept file in a temporary folder.
{
  const dir = mkdtempSync(join(tmpdir(), 'sparat-history-check-'));
  try {
    const Q = Z('2026-11-22T15:00:00Z'), M = 60000, slotQ = historySlot(Q);   // a quarter's start (16:00 Swedish)
    const ids = ['1/2026-11-22', '2/2026-11-22', '3/2026-11-22'];
    const start = (now, file = null, logs = []) => {
      const state = createState(), shelf = createShelf();
      // (as the passings stream's first answer after a start: the trains' lateness)
      state.addPassings(ids.map((id, k) => ({ key: id, station: 'Cst', activity: 'Avgang', time: Q - 30 * M, minutes: k * 4, brand: 'SJ' })), now, { first: true });
      return { state, shelf, logs, hist: createHistory({ state, shelf, file, now, log: m => logs.push(m) }) };
    };
    // The clock from `from` up to `to`: a report from each train every 20 s, a live file's tick every 5 s (+50 ms).
    const go = (run, from, to, which = ids) => {
      for (let t = from; t < to; t += 5000) {
        if (t % 20000 === 0) run.state.addRecords(which.map(id => ({ id, number: id.split('/')[0], lon: 18 + Number(id[0]) + (t - Q) / 6e7, lat: 59 + (t - Q) / 9e7, speed: 100, bearing: 45, time: t - 3000 })), t);
        run.hist.tick(t + 50);
      }
    };
    const fileOf = (run, slot) => { const f = run.shelf.get(historyName(slot)); return f ? JSON.parse(f.json) : null; };
    const sumOf = run => { const n = run.shelf.names().daysum; return n ? JSON.parse(run.shelf.get(n).json) : null; };
    const BEGIN = Q - 2 * M, STOP = Q + 7 * M + 20000;   // started 15:58, stopped 16:07:20

    // A fetcher never stopped (no file kept: memory only, as before): what the quarter's file and the overview should be.
    const whole = start(BEGIN);
    go(whole, BEGIN, Q + 15 * M + 10000);
    const want = fileOf(whole, slotQ), wantSum = sumOf(whole);
    ok(want?.trains.length === 3 && want.trains.every(r => r.length === 13 && r[5].length === 15) && wantSum?.slots.length === 2,
      `a fetcher never stopped: the quarter's file has each train's 15 points, the overview both quarters (${want?.trains.map(r => r[5].length).join(' ')}; ${wantSum?.slots.length})`);

    // Stopped mid-quarter (16:07:20) and started again 20 s later.
    const file = join(dir, KEPT_NAME);
    const a = start(BEGIN, file);
    go(a, BEGIN, STOP);
    const size = statSync(file).size;
    const b = start(STOP + 20000, file);
    go(b, STOP + 20000, STOP + 25000);
    // (the overview at once from the counts kept, not only at the quarter's end: a page opened meanwhile got no bars;
    // Max, 2026-12-05, after the restart of 4 Dec 21:28)
    const sumAtOnce = sumOf(b);
    ok(sumAtOnce?.slots.map(r => r[0] - slotQ).join() === '-1', `started again: the overview goes out with the first tick, the quarter before in it (${sumAtOnce ? sumAtOnce.slots.map(r => r[0] - slotQ).join(' ') || 'none' : 'no overview'})`);
    go(b, STOP + 25000, Q + 15 * M + 10000);
    const got = fileOf(b, slotQ), gotSum = sumOf(b);
    ok(isDeepStrictEqual(got, want), `stopped mid-quarter and started again: the quarter's file holds the samples from before the stop, exactly the file of a fetcher never stopped (${got?.trains.map(r => r[5].length).join(' ')} points; first at ${got ? new Date(got.t + got.trains[0]?.[5][0] * 1000).toISOString().slice(11, 19) : '-'}Z)`);
    ok(isDeepStrictEqual(gotSum, wantSum), `... and the day's overview holds the quarters from before the stop (${gotSum?.slots.map(r => r[0] - slotQ).join(' ')})`);
    ok(fileOf(b, slotQ - 1) === null && readdirSync(dir).join() === KEPT_NAME && b.logs.some(l => /goes on from before the restart/.test(l)),
      `... a quarter already made is not made again, no temporary file is left, the log says it goes on (${readdirSync(dir).join(', ')}; ${size} bytes kept for 3 trains)`);

    // A train that left the map before the stop is still in the quarter's file.
    const dir2 = mkdtempSync(join(tmpdir(), 'sparat-history-check-'));
    try {
      const f2 = join(dir2, KEPT_NAME);
      const c = start(BEGIN, f2);
      go(c, BEGIN, STOP);
      const d = start(STOP + 20000, f2);
      go(d, STOP + 20000, Q + 15 * M + 10000, ids.slice(0, 2));   // train 3 reports nothing after the restart
      const gone = fileOf(d, slotQ)?.trains.find(r => r[0] === ids[2]);
      ok(gone && gone[5].length === 8 && historyOf(gone, Q).until === Q + 7 * M, `a train not heard of after the restart keeps its points from before (${gone?.[5].length} points, on the map until ${gone ? new Date(historyOf(gone, Q).until).toISOString().slice(11, 16) : '-'}Z)`);

      // Stopped over the quarter's end (16:07:20 to 16:16:30): that quarter's file was never made; at the start it goes
      // out with what it had. Then on: the next quarter (started midway) and the overview with all three.
      const e = start(BEGIN, f2);
      go(e, BEGIN, STOP);
      const g = start(Q + 16 * M + 30000, f2);
      const early = fileOf(g, slotQ);
      go(g, Q + 16 * M + 30000, Q + 30 * M + 10000);
      const st = g.hist.status(Q + 31 * M + 30000);
      ok(early?.trains.length === 3 && early.trains.every(r => r[5].length === 8) && early.t === Q && early.slot === slotQ && early.kind === 'history' && early.v === FORMAT && early.every === HISTORY_EVERY_MS,
        `stopped over the quarter's end: at the start that quarter goes out with what it had (${early?.trains.map(r => r[5].length).join(' ')} points)`);
      ok(sumOf(g)?.slots.map(r => r[0] - slotQ).join() === '-1,0,1' && st.missing === 0 && st.quarters === 2,
        `... the overview has the quarter before, that one and the next; no quarter without a file (${sumOf(g)?.slots.map(r => r[0] - slotQ).join(' ')}; ${st.missing} of ${st.quarters})`);

      // Stopped for more than a quarter (16:07:20 to 16:40:30): 16:15-16:30 has no file, and the status says so.
      const h = start(BEGIN, f2);
      go(h, BEGIN, STOP);
      const k = start(Q + 40 * M + 30000, f2);
      go(k, Q + 40 * M + 30000, Q + 45 * M + 10000);
      const st2 = k.hist.status(Q + 46 * M + 30000);
      ok(fileOf(k, slotQ) && !fileOf(k, slotQ + 1) && fileOf(k, slotQ + 2) && st2.missing === 1 && st2.quarters === 3 && st2.since === BEGIN,
        `stopped for 33 minutes: one quarter has no history file, and the status counts it (${st2.missing} of ${st2.quarters})`);
      ok(whole.hist.status(Q + 16 * M + 30000).missing === 0 && whole.hist.status(Q + 16 * M + 30000).quarters === 1, `a fetcher never stopped: none missing (${JSON.stringify(whole.hist.status(Q + 16 * M + 30000))})`);

      // Stopped for more than a day: nothing from the kept file is used; every quarter of the last day counts as missing.
      const late = start(Q + 26 * 60 * M, f2);
      const st3 = late.hist.status(Q + 26 * 60 * M);
      ok(late.shelf.all().length === 0 && late.hist.sums().size === 0 && st3.missing === 96 && st3.quarters === 96,
        `stopped for 26 hours: the kept quarter and counts are too old to use (${late.shelf.all().length} files, ${late.hist.sums().size} counts; ${st3.missing} of ${st3.quarters} quarters without a file)`);

      // A kept file that is not what the fetcher writes: started without it, said in the log, nothing thrown.
      let threw = null, junk = null;
      for (const body of [Buffer.from('not packed'), gzipSync('{"v":1,"since":"x"}'), gzipSync('[1,2]'), gzipSync(JSON.stringify({ v: 1, at: Q, since: BEGIN, sums: [[slotQ - 1, 'a']], history: { slot: slotQ, t: Q, trains: [[1, 2], null] } }))]) {
        writeFileSync(f2, body);
        try { junk = start(Q + 5 * M, f2); go(junk, Q + 5 * M, Q + 6 * M); } catch (err) { threw = err; }
      }
      ok(!threw && junk.hist.sums().size === 0 && junk.state.peekHistory(slotQ).length === 3, `a kept file of another shape: started without it, nothing thrown${threw ? ` (${threw.message})` : ''}`);
    } finally { rmSync(dir2, { recursive: true, force: true }); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
console.log(failed ? `history-check FAILED: ${failed} (${((Date.now() - T0) / 1000).toFixed(1)} s)` : `history-check ok (${((Date.now() - T0) / 1000).toFixed(1)} s)`);
process.exit(failed ? 1 : 0);
