// The way not known, minute by minute, as a passenger could have known it (TODO 77; Codex, 2026-11-28: "Validate what
// a passenger could know at each minute"). The recording's timetable rows (data/timetable-<name>.jsonl, each with the
// time it came: got) are taken in as they came; at each minute the card's trip is joined (src/trip.js joinPieces), its
// plan changes read (planChanges) and its legs not known worked out (src/way-unknown.js), with no line on a map: the
// stops listed and the places passed. It prints each change and checks what must hold:
//   - VR 2021 and 2023 on 28 Nov: a leg not known from the start (Skövde taken out, the times moved), ending where
//     Trafikverket lists the next stop (shrinks at Nässjö), none left once the train has passed it;
//   - the same trip with Skövde taken out but its times not moved (a stop skipped on the same way): no leg.
// The deleted Skövde rows came with no number (the recording asked without AdvertisedTrainIdent): 09:08 is 2021's,
// 10:05 is 2023's (their old plans; tools/detour-fixture.mjs the same).
// Run: node tools/way-check.mjs [data/timetable-<name>.jsonl]   exit code 1 when a check fails; skipped without the recording.
import { readFileSync, existsSync } from 'node:fs';
import { joinPieces, planChanges } from '../src/trip.js';
import { unknownLegs } from '../src/way-unknown.js';

const file = process.argv[2] ?? 'data/timetable-2026-11-28T08-16-23-004Z.jsonl';
if (!existsSync(file)) { console.log(`way-check skipped: no ${file}`); process.exit(0); }
const TRIPS = { 2021: { ops: ['2021', '23001', '23002', '23011'], sk: '09:08', first: '2021' }, 2023: { ops: ['23007', '23006', '2023'], sk: '10:05', first: '23007' } };
// The timetable recording holds what came during it (and at its start only rows changed lately): the trips' other
// rows come from the routes saved after it (data/routes-<name>.jsonl), each counted as known from the start unless the
// recording saw it come later (Nässjö and Falköping, 09:39-09:57).
const rows = [], firstGot = new Map();
const keyOf = a => `${a.OperationalTrainNumber ?? ''}|${a.LocationSignature}|${a.ActivityType}|${a.AdvertisedTimeAtLocation}`;
const tripOf = (a) => {
  for (const [n, tr] of Object.entries(TRIPS)) {
    const op = a.OperationalTrainNumber;
    if (op ? tr.ops.includes(op) : a.Deleted && a.LocationSignature === 'Sk' && a.AdvertisedTimeAtLocation?.slice(11, 16) === tr.sk) return n;
  }
  return null;
};
for (const line of readFileSync(file, 'utf8').split('\n')) {
  if (!line) continue;
  const a = JSON.parse(line), n = tripOf(a);
  if (!n) continue;
  rows.push({ ...a, n, AdvertisedTrainIdent: n });
  const k = keyOf(a), g = Date.parse(a.got);
  if (!firstGot.has(k) || g < firstGot.get(k)) firstGot.set(k, g);
}
const routesFile = file.replace('timetable-', 'routes-');
if (existsSync(routesFile)) for (const line of readFileSync(routesFile, 'utf8').split('\n')) {
  if (!line) continue;
  const a = JSON.parse(line), n = tripOf(a);
  if (n && !a.Deleted) rows.push({ ...a, n, AdvertisedTrainIdent: n, got: new Date(firstGot.get(keyOf(a)) ?? 0).toISOString() });
}
const hhmm = ms => new Date(ms + 3600000).toISOString().slice(11, 16);   // (Swedish winter time)
// The trip as known at moment T: each row's newest version that had come; actual times only once passed.
function asAt(n, T, { keepTimes = false } = {}) {
  const now = new Map();
  for (const a of rows) {
    if (a.n !== n || Date.parse(a.got) > T) continue;
    // (the newest version's fields over the others': the recording's rows lack the ends and the company the saved
    // routes have, which join a trip's pieces: src/trip.js grow)
    const k = keyOf(a), had = now.get(k);
    if (!had) now.set(k, a);
    else if (Date.parse(a.ModifiedTime ?? 0) >= Date.parse(had.ModifiedTime ?? 0)) now.set(k, { ...had, ...a });
    else now.set(k, { ...a, ...had });
  }
  let list = [...now.values()].map(a => (a.TimeAtLocation && Date.parse(a.TimeAtLocation) > T ? { ...a, TimeAtLocation: undefined } : a));
  // (a stop skipped on the same way: the deleted rows' times put back on today's, so nothing but Skövde changed)
  if (keepTimes) list = list.filter(a => !a.Deleted || a.LocationSignature === 'Sk');
  return list;
}
function placesAt(trip) {
  const places = [];
  for (const a of trip.rows) {
    if (!a.Advertised && !a.TimeAtLocation) continue;   // (ahead only the stops are listed)
    const prev = places.at(-1);
    if (prev && prev.sig === a.LocationSignature) { prev.stop ||= a.Advertised; prev.actual ||= Boolean(a.TimeAtLocation); continue; }
    places.push({ sig: a.LocationSignature, stop: Boolean(a.Advertised), actual: Boolean(a.TimeAtLocation), t: Date.parse(a.AdvertisedTimeAtLocation) });
  }
  return places;
}
let failed = 0;
const check = (ok, what) => { if (!ok) failed++; console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); };
const T0 = Date.parse('2026-11-28T08:17:00Z'), T1 = Date.parse('2026-11-28T12:15:00Z');
for (const n of Object.keys(TRIPS)) {
  console.log(`== ${n}`);
  const seen = [];
  let lastText = null;
  for (let T = T0; T <= T1; T += 60000) {
    const all = asAt(n, T), trip = joinPieces(all, TRIPS[n].first) ?? joinPieces(all, TRIPS[n].ops.find(op => all.some(a => a.OperationalTrainNumber === op && !a.Deleted)));
    if (!trip) continue;
    const places = placesAt(trip), ch = planChanges(all, trip), legs = unknownLegs(places, ch);
    const text = (legs.map(s => `${places[s.i].sig}->${places[s.j].sig}${s.gone.length ? ` (gone ${s.gone.join(',')})` : ''}`).join(', ') || 'none') +
      `   (stops ${places.filter(p => p.stop).map(p => p.sig).join(' ')}; taken out ${ch?.gone.map(g => `${g.sig} ${hhmm(g.t)}`).join(', ') || '-'}; times moved ${Boolean(ch?.retimed)})`;
    if (text !== lastText) { console.log(`  ${hhmm(T)} not known: ${text}`); lastText = text; }
    seen.push({ T, legs: legs.map(s => [places[s.i].sig, places[s.j].sig]), stops: places.filter(p => p.stop).map(p => p.sig) });
  }
  const first = seen[0], lastSeen = seen.at(-1);
  check(first?.legs.length === 1 && first.legs[0][0] === 'K', `${n} at ${hhmm(first.T)}: one leg not known from Katrineholm (${JSON.stringify(first?.legs)})`);
  const withN = seen.find(s => s.stops.includes('N'));
  check(Boolean(withN) && withN.legs.every(l => l[1] === 'N' || l[1] === 'Hrc'), `${n} once Nässjö is listed (${withN ? hhmm(withN.T) : '-'}): the leg ends at the next listed stop (${JSON.stringify(withN?.legs)})`);
  check(lastSeen.legs.length === 0, `${n} at ${hhmm(lastSeen.T)}: no leg left`);
  // the same trip, Skövde taken out but no time moved
  const all = asAt(n, T0, { keepTimes: true }), trip = joinPieces(all, TRIPS[n].first);
  const ch = planChanges(all, trip);
  check(ch && !ch.retimed && unknownLegs(placesAt(trip), ch).length === 0, `${n} with only Skövde taken out (times as before): no leg (retimed ${ch?.retimed})`);
}
console.log(failed ? `way-check: ${failed} failed` : 'way-check ok');
process.exit(failed ? 1 : 0);
