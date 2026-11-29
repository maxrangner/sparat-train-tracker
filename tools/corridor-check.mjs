// Does the guessed way between two stops follow the places the train really passed? (Max, 2026-11-29: SJ 263
// Södertälje syd → Norrköping C drawn via Nyköping, the train ran via Gnesta and Katrineholm; "fix global rules".)
// Trafikverket lists the places a train only passes once it has passed them, so ahead the way between two stops is
// the page's guess (src/path.js, the cheapest way by src/rail-net.js's costs). A recording's routes, saved after it
// (data/routes-<name>.jsonl), hold the places each finished train passed: for every leg between two passenger stops
// both passed, with places passed between them, the way the page guesses from the two stops alone is built and each
// passed place measured against it; over FAR_M off: the leg is wrong.
// Measured 2026-11-29 on the 13 recordings below (14,644 legs): shortest way 121 wrong (94 of them Stockholm C or
// Södertälje syd <-> Norrköping C), fastest by design speed 26; then counted as the page does (trips split and ordered
// by src/trip.js, turning round at stations allowed) 15 of 14,675: one-off detours 5 (VR 2047 via Borås 15 Nov,
// charter 112 via Västerås, Vy 8943 three legs, 28 Nov), Göteborg Gamlestaden <-> Vara via Trollhättan 4 (Västtåg,
// every day), SJ Värnamo <-> Linköping via Alvesta 3 (a detour day, 28 Nov), the passed places out of order 3 (night
// train 344 3.5 h late, its passings planned anew; Öresundståg 1165, two runs 21 h apart joined as one; TODO 79).
// Fails when more than MAX_WRONG legs are wrong, or any of the GUARD pairs is.
// Run: node tools/corridor-check.mjs [--list]   (--list: every wrong pair)   exit code 1 on a failure
import { readFileSync, existsSync } from 'node:fs';
import { netFromJSON } from '../src/rail-net.js';
import { pathOf } from '../src/path.js';
import { tripsOf, joinPieces } from '../src/trip.js';

const RECORDINGS = ['2026-11-13T04-00-00-000Z', '2026-11-13T10-30-00-013Z', '2026-11-14T09-00-00-018Z', '2026-11-15T22-15-13-852Z',
  '2026-11-17T15-00-00-001Z', '2026-11-18T14-01-14-329Z', '2026-11-19T10-30-00-013Z', '2026-11-19T22-28-02-750Z',
  '2026-11-21T12-38-00-336Z', '2026-11-24T18-16-04-654Z', '2026-11-24T20-13-23-163Z', '2026-11-28T08-16-23-004Z',
  '2026-11-29T09-10-39-067Z'];
const FAR_M = 2000, MAX_WRONG = 15;
const GUARD = ['Söö>Nr', 'Nr>Söö', 'Cst>Nr', 'Nr>Cst'];   // Södertälje syd / Stockholm C <-> Norrköping C: via Katrineholm

const files = RECORDINGS.map(n => `data/routes-${n}.jsonl`).filter(existsSync);
if (!files.length) { console.log('corridor-check skipped: none of its recordings is here'); process.exit(0); }
if (files.length < RECORDINGS.length) console.log(`note: ${RECORDINGS.length - files.length} of its recordings missing, the limit still ${MAX_WRONG}`);
const net = netFromJSON(JSON.parse(readFileSync('public/rail-net.json', 'utf8')));
const stations = new Map(JSON.parse(readFileSync('data/stations.json', 'utf8')).map((s) => {
  const m = s.Geometry?.WGS84?.match(/POINT \(([\d.-]+) ([\d.-]+)\)/);
  return [s.LocationSignature, m ? { lon: +m[1], lat: +m[2], name: s.AdvertisedLocationName } : null];
}));

const R = Math.PI / 180;
// Metres from place p to the nearest point of a line [[lon, lat], ...].
function distTo(p, coords) {
  const k = Math.cos(p.lat * R);
  let best = Infinity;
  for (let i = 0; i + 1 < coords.length; i++) {
    const [ax, ay] = coords[i], [bx, by] = coords[i + 1];
    const ux = (bx - ax) * k, uy = by - ay, vx = (p.lon - ax) * k, vy = p.lat - ay, L = ux * ux + uy * uy;
    const t = L ? Math.max(0, Math.min(1, (ux * vx + uy * vy) / L)) : 0;
    best = Math.min(best, Math.hypot(vx - t * ux, vy - t * uy));
  }
  return best * R * 6371000;
}

// Every leg (two passenger stops both passed, places passed between), counted: "A>B|p1,p2,..." -> how many.
const when = r => r.AdvertisedTimeAtLocation ?? r.TimeAtLocation ?? '';
const legs = new Map(), seen = new Set();
for (const f of files) {
  const trips = new Map();
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line) continue;
    const r = JSON.parse(line);
    if (r.Deleted || r.Canceled || !when(r) || !r.ScheduledDepartureDateTime) continue;
    const k = `${r.AdvertisedTrainIdent}|${r.ScheduledDepartureDateTime.slice(0, 10)}`;
    (trips.get(k) ?? trips.set(k, []).get(k)).push(r);
  }
  // One number's rows on one day split into trips and put in trip order as the page does (src/trip.js): two trains
  // with the same number (SJ 20 and Snälltåget's night train 20, 27 Nov) are not one.
  for (const [k0, all] of trips) for (const trip of tripsOf(all)) {
    const k = `${k0}|${trip.operational}`;
    if (seen.has(k)) continue;   // a trip in two recordings: once
    seen.add(k);
    const rows = joinPieces(all, trip.operational).rows.filter(r => when(r));
    const places = [];
    for (const r of rows) {
      const last = places[places.length - 1];
      if (last?.sig === r.LocationSignature) { last.stop ||= r.Advertised; last.passed ||= Boolean(r.TimeAtLocation); continue; }
      places.push({ sig: r.LocationSignature, stop: r.Advertised, passed: Boolean(r.TimeAtLocation) });
    }
    const stops = places.map((p, i) => (p.stop ? i : -1)).filter(i => i >= 0);
    for (let q = 0; q + 1 < stops.length; q++) {
      const a = places[stops[q]], b = places[stops[q + 1]];
      if (a.sig === b.sig || !a.passed || !b.passed || !stations.get(a.sig) || !stations.get(b.sig)) continue;
      const between = places.slice(stops[q] + 1, stops[q + 1]).filter(p => p.passed && stations.get(p.sig)).map(p => p.sig);
      if (!between.length) continue;
      const key = `${a.sig}>${b.sig}|${between.join(',')}`;
      legs.set(key, (legs.get(key) ?? 0) + 1);
    }
  }
}

// Where the way may turn round, as on the page (src/station-list.js reversals(): the passenger stations; stations.json
// doesn't say which, so: every place some train in these recordings stops at).
const stopsSeen = new Set();
for (const f of files) for (const line of readFileSync(f, 'utf8').split('\n')) if (line.includes('"Advertised":true')) stopsSeen.add(JSON.parse(line).LocationSignature);
const reversals = [...stopsSeen].map(s => stations.get(s)).filter(Boolean).map(s => ({ lon: s.lon, lat: s.lat }));

const ways = new Map(), wrong = new Map();
let total = 0, wrongN = 0;
for (const [key, n] of legs) {
  const [pair, between] = key.split('|');
  const [a, b] = pair.split('>');
  let way = ways.get(pair);
  if (!way) { way = pathOf([{ ...stations.get(a), stop: true }, { ...stations.get(b), stop: true }], net, { reversals }); ways.set(pair, way); }
  total += n;
  const off = Math.max(...between.split(',').map(s => distTo(stations.get(s), way.coords)));
  if (off > FAR_M) { wrongN += n; wrong.set(pair, (wrong.get(pair) ?? 0) + n); }
}

const name = s => stations.get(s)?.name ?? s;
console.log(`corridor-check: ${files.length} recordings, ${total} legs, ${wrongN} drawn over ${FAR_M / 1000} km off the places passed (at most ${MAX_WRONG})`);
if (process.argv.includes('--list')) for (const [pair, n] of [...wrong].sort((x, y) => y[1] - x[1])) console.log(`  ${n}\t${pair.split('>').map(name).join(' > ')}`);
const guarded = GUARD.filter(p => wrong.has(p));
for (const p of guarded) console.log(`FAIL ${p.split('>').map(name).join(' > ')}: ${wrong.get(p)} legs drawn the wrong way (expected via Katrineholm)`);
if (wrongN > MAX_WRONG) console.log(`FAIL ${wrongN} wrong legs, more than ${MAX_WRONG}`);
process.exit(guarded.length || wrongN > MAX_WRONG ? 1 : 0);
