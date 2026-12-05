// Does the route worker give the same path as the page's own search? (TODO 77 c; the blind spot found 2026-11-28: the
// worker's messages left out `actual`, so the page's searches never had the turn rule at the last passed place, and
// nothing compared the two.) The page searches an open train's path with pathOf (src/path.js); since 2026-11-21 the
// search runs in a Web Worker: src/path-async.js packs the places and options into messages, src/path-worker.js loads
// its own copy of the rail network, runs the same pathOf and sends the path back. This asks both for the same
// searches and fails when a path differs: its length, any point, a stop's dot, or the count of straight pieces.
// Node only, no browser, nothing under src/ changed for it:
//   - src/path-async.js's own createPathSearch does the packing, as on the page. `Worker` and `location`, which Node
//     lacks, are stand-ins here: the stand-in Worker starts a node:worker_threads thread (this same file, its first
//     part below), which gives src/path-worker.js a `self` and a `fetch` that reads a file, and passes the messages on.
//     Messages are copied between the threads as a browser copies them (structured clone).
//   - the page's side: pathOf with the whole places, on a network loaded as the other offline tools load it.
// The searches (50, from one recording's timetable; default the first core recording in tools/recordings.json):
//   - 25 whole trips as the page asks them (src/route-overlay.js placesOf: stop, actual, mark from
//     public/stop-places.json), 15 of them with a passed and a not yet passed part;
//   - 20 pairs of places: a trip's two neighbouring stops with the passings between left out, 5 from a fixed track (snap);
//   - 5 made up, because real trains seldom turn: 4 trains sent back at a passing they have passed (the turn rule that
//     `actual` drives), and Skövde C - Borås C (the way turns round at a station from the list);
//   - with the stations where a route may turn round (the worker gets that list once, then "true"), every fifth without.
//     (data/stations.json has no "advertised" mark: the list is the stations the timetable has passenger stops at.)
// Two things keep the check from passing blind:
//   - a worker that fails makes src/path-async.js search on the page instead, which would compare the page with itself:
//     every search must have been answered by the worker, with no warning from path-async;
//   - a field lost on the way must be able to show: the page's own search is run again without each field (actual, mark,
//     snap, reversals); where no path changes, the last lines say "not checked" for that field (exit 0: the searches
//     could not tell, the worker is not at fault).
// Run: node tools/path-worker-check.mjs [data/timetable-<name>.jsonl]   (offline, ~10 s)
//   --fault actual|mark|snap|reversals  lose that field on the way to the worker, to see this check fail (it must)
//   exit 0: the same paths; 1: a path differs or the worker did not answer; 3: nothing to check with (a file missing)
import { readFileSync, existsSync } from 'node:fs';
import { Worker as NodeWorker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { basename, dirname, resolve } from 'node:path';

if (!isMainThread) {
  // ---------- the worker's thread: what a browser gives src/path-worker.js ----------
  const scope = { onmessage: null, postMessage: m => parentPort.postMessage(m) };
  Object.defineProperty(globalThis, 'self', { value: scope, configurable: true, writable: true });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, ...rest) => (String(url).startsWith('file:') ? new Response(readFileSync(fileURLToPath(String(url)))) : realFetch(url, ...rest));
  const loaded = import(workerData.script);   // src/path-worker.js, as src/path-async.js named it
  parentPort.on('message', async (data) => { await loaded; scope.onmessage({ data }); });
} else {
  // ---------- the page's side ----------
  const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const at = (...p) => resolve(ROOT, ...p);
  const nothing = (why) => { console.log(`path-worker-check: not checked: ${why}`); process.exit(3); };
  const WHOLE = 25, PAIRS = 20, SNAPPED = 5, WAIT_MS = 5 * 60000;
  const TURN_AT = ['Åkarp', 'Lockarp', 'Getå', 'Arlanda nedre'], TURN_ROUND = [['Skövde C', 'Borås C']];   // (the made-up searches, below)

  const list = JSON.parse(readFileSync(at('tools/recordings.json'), 'utf8')).recordings;
  const given = process.argv.slice(2).find(a => a.endsWith('.jsonl'));
  const FAULT = process.argv.includes('--fault') ? process.argv[process.argv.indexOf('--fault') + 1] : null;
  if (FAULT && !['actual', 'mark', 'snap', 'reversals'].includes(FAULT)) { console.log('--fault actual|mark|snap|reversals'); process.exit(2); }
  const file = given ? resolve(given) : list.filter(x => x.role === 'core' && x.timetable).map(x => at('data', `timetable-${x.name}.jsonl`)).find(f => existsSync(f));
  if (!file || !existsSync(file)) nothing(`no timetable recording here (${given ?? 'the core recordings of tools/recordings.json'})`);
  for (const f of ['public/rail-net.json', 'data/stations.json']) if (!existsSync(at(f))) nothing(`${f} is not here`);

  const { netFromJSON } = await import('../src/rail-net.js');
  const { pathOf } = await import('../src/path.js');
  const { createPathSearch } = await import('../src/path-async.js');
  const net = netFromJSON(JSON.parse(readFileSync(at('public/rail-net.json'), 'utf8')));
  const stations = new Map(JSON.parse(readFileSync(at('data/stations.json'), 'utf8')).map((s) => {
    const m = /POINT \(([-\d.]+) ([-\d.]+)/.exec(s.Geometry?.WGS84 ?? '');
    return [s.LocationSignature, m ? { sig: s.LocationSignature, name: s.AdvertisedLocationName, lon: +m[1], lat: +m[2] } : null];
  }).filter(([, v]) => v));
  // Where a station's ring is drawn (as src/station-list.js shownAt): a stop's mark.
  const stopPlaces = existsSync(at('public/stop-places.json')) ? JSON.parse(readFileSync(at('public/stop-places.json'), 'utf8')).places : {};
  const shownAt = (st) => { const p = stopPlaces[st.sig]; return p ? { ...st, lon: p[0], lat: p[1] } : st; };

  // Each train's rows (the newest version of each, as tools/path-check.mjs), then its places as the page makes them.
  const trains = new Map(), advertised = new Set();
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue;
    const a = JSON.parse(line);
    if (a.Deleted || !a.OperationalTrainNumber || !a.AdvertisedTimeAtLocation) continue;
    if (a.Advertised === true) advertised.add(a.LocationSignature);
    const key = `${a.OperationalTrainNumber}/${String(a.ScheduledDepartureDateTime).slice(0, 10)}`;
    if (!trains.has(key)) trains.set(key, new Map());
    trains.get(key).set(`${a.LocationSignature}|${a.ActivityType}|${a.AdvertisedTimeAtLocation}`, a);
  }
  const reversals = [...advertised].sort().map(sig => stations.get(sig)).filter(Boolean);
  const trips = [];
  for (const key of [...trains.keys()].sort()) {
    const rows = [...trains.get(key).values()].sort((a, b) => Date.parse(a.AdvertisedTimeAtLocation) - Date.parse(b.AdvertisedTimeAtLocation) || (a.ActivityType === 'Ankomst' ? -1 : 1));
    const places = [];
    for (const a of rows) {
      const st = stations.get(a.LocationSignature);
      if (!st) continue;
      const prev = places.at(-1), actual = a.TimeAtLocation ? Date.parse(a.TimeAtLocation) : null;
      if (prev?.sig === st.sig) { prev.stop ||= a.Advertised === true; prev.actual ||= actual; continue; }
      places.push({ sig: st.sig, name: st.name, lon: st.lon, lat: st.lat, stop: a.Advertised === true, actual, t: Date.parse(a.AdvertisedTimeAtLocation), mark: shownAt(st) });
    }
    if (places.length >= 3) trips.push({ key, places });
  }
  // n of a list, evenly spread (the same ones every run).
  const spread = (l, n) => (l.length <= n ? l : Array.from({ length: n }, (_, k) => l[Math.floor(k * l.length / n)]));
  const both = t => t.places.some(p => p.actual) && t.places.some(p => !p.actual);
  const whole = [...spread(trips.filter(both), Math.ceil(WHOLE * 0.6)), ...spread(trips.filter(t => !both(t)), WHOLE)].slice(0, WHOLE);
  // A pair: two neighbouring stops of a trip with at least one passing between them, the pair nearest the trip's middle.
  const pairs = [];
  for (const t of spread(trips.filter(t => !whole.includes(t)), PAIRS * 6)) {
    if (pairs.length >= PAIRS) break;
    const stops = t.places.map((p, i) => (p.stop ? i : -1)).filter(i => i >= 0);
    const gaps = stops.slice(1).map((j, k) => [stops[k], j]).filter(([i, j]) => j - i > 1);
    if (!gaps.length) continue;
    const [i, j] = gaps[gaps.length >> 1];
    pairs.push({ key: t.key, places: [t.places[i], t.places[j]] });
  }
  // Made up, so that a field lost on the way shows as another path (measured 2026-12-05 on the core recording of 12 Nov
  // 06:00: none of its 123 real trips with a passing passed last, and none of its 1,257 pairs of neighbouring stops,
  // changes its path without `actual` or without the turn-round list; real trains seldom turn). The turn rule: a real
  // trip cut at a passing it has passed and sent back to the place two before (8 of 300 such changed, at these
  // places; per place the first of up to 8 trips whose path does change, else the first). Turning round: Skövde C -
  // Borås C, the way that reverses at Herrljunga (src/path.js REV_*).
  const sentBack = [];
  for (const name of TURN_AT) {
    const at = t => t.places.findIndex((p, i) => i >= 3 && !p.stop && p.name === name);
    const made = trips.filter(t => at(t) >= 0).slice(0, 8).map((t) => {
      const k = at(t);
      return { what: `a train past ${name} sent back to ${t.places[k - 2].name} (made up from ${t.key})`,
        places: [...t.places.slice(0, k + 1).map(p => ({ ...p, actual: p.actual ?? p.t })), { ...t.places[k - 2], actual: null }] };
    });
    const turns = s => JSON.stringify(pathOf(s.places, net, { reversals }).coords) !== JSON.stringify(pathOf(s.places.map(({ actual, ...p }) => p), net, { reversals }).coords);
    if (made.length) sentBack.push(made.find(turns) ?? made[0]);
  }
  const named = name => [...stations.values()].find(st => st.name === name);
  const round = TURN_ROUND.map(pair => pair.map(named)).filter(([a, b]) => a && b).map(([a, b]) => ({ what: `pair ${a.name} - ${b.name} (made up: turning round)`,
    places: [a, b].map(st => ({ sig: st.sig, name: st.name, lon: st.lon, lat: st.lat, stop: true, actual: null, t: 0, mark: shownAt(st) })) }));
  const searches = [
    ...[
      ...whole.map(t => ({ what: `trip ${t.key} (${t.places.length} places${both(t) ? ', part passed' : ''})`, places: t.places })),
      ...pairs.map((t, k) => {
        const [a, b] = t.places, own = k < SNAPPED ? net.snap(a, null, 300) : null;
        return { what: `pair ${a.name} - ${b.name} (${t.key}${own ? ', from a fixed track' : ''})`, places: [own ? { ...a, snap: own } : a, b] };
      }),
    ].map((s, k) => ({ ...s, options: k % 5 === 4 ? {} : { reversals } })),
    ...[...sentBack, ...round].map(s => ({ ...s, options: { reversals } })),
  ];
  if (searches.length < 10) nothing(`only ${searches.length} searches could be made from ${file}`);

  // ---------- the stand-ins for what Node lacks, then the page's own asking code ----------
  const threads = [], warns = [];
  let answers = 0;
  class StandInWorker {
    constructor(url) {
      this.onmessage = null; this.onerror = null;
      this.thread = new NodeWorker(new URL(import.meta.url), { workerData: { script: String(url) } });
      this.thread.on('message', (data) => { if (data?.path) answers++; this.onmessage?.({ data }); });
      this.thread.on('error', e => this.onerror?.(e));
      threads.push(this.thread);
    }
    // (--fault: the field is lost on the way, as `actual` was in src/path-async.js until 2026-11-28)
    postMessage(m) {
      const places = FAULT && FAULT !== 'reversals' ? m.places?.map(({ [FAULT]: gone, ...p }) => p) : m.places;
      this.thread.postMessage(m.places ? { ...m, places, options: { ...m.options, reversals: FAULT === 'reversals' ? false : m.options.reversals } } : m);
    }
    terminate() { return this.thread.terminate(); }
  }
  Object.defineProperty(globalThis, 'Worker', { value: StandInWorker, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'location', { value: { href: pathToFileURL(at('public', 'index.html')).href }, configurable: true, writable: true });
  console.warn = (...a) => warns.push(a.join(' '));   // (path-async warns when it falls back to the page's own search)

  let failed = 0;
  const ok = (good, what) => { console.log(`${good ? 'ok  ' : 'FAIL'} ${what}`); if (!good) failed++; };
  const finish = async () => {
    await Promise.all(threads.map(t => t.terminate()));
    console.log(failed ? `path-worker-check FAILED (${failed})` : `path-worker-check ok: the route worker and the page's own search give the same path in ${searches.length} searches`);
    process.exit(failed ? 1 : 0);
  };
  // (a worker that never answers: said, not waited for without end; long enough for a busy PC, the run takes seconds)
  const giveUp = setTimeout(() => { ok(false, `no answer from the route worker within ${WAIT_MS / 60000} minutes (${answers} of ${searches.length} searches answered)`); finish(); }, WAIT_MS);

  const R = Math.PI / 180;
  const metres = (a, b) => Math.hypot((b[0] - a[0]) * Math.cos(a[1] * R), b[1] - a[1]) * R * 6371000;
  // What differs between the page's path (a) and the worker's (b): a sentence, or null when they are the same.
  function differs(a, b) {
    if (!b || !Array.isArray(b.coords)) return 'the worker gave no path';
    if (a.coords.length !== b.coords.length) return `length: ${a.coords.length} points on the page, ${b.coords.length} from the worker`;
    for (let k = 0; k < a.coords.length; k++) if (a.coords[k][0] !== b.coords[k][0] || a.coords[k][1] !== b.coords[k][1])
      return `point ${k} of ${a.coords.length}: ${metres(a.coords[k], b.coords[k]).toFixed(1)} m apart (and ${a.coords.filter((c, i) => c[0] !== b.coords[i][0] || c[1] !== b.coords[i][1]).length - 1} more)`;
    for (const f of new Set([...Object.keys(a), ...Object.keys(b)])) if (JSON.stringify(a[f]) !== JSON.stringify(b[f])) return `"${f}" differs`;
    return null;
  }

  const search = createPathSearch(new URL('rail-net.json', location.href).href, () => net);
  ok(search.offThread(), 'the route worker started (src/path-async.js, src/path-worker.js on a thread of its own)');
  let same = 0, points = 0, onRails = 0, pageMs = 0;
  const t0 = performance.now();
  for (const s of searches) {
    const t1 = performance.now();
    const here = s.here = pathOf(s.places, net, s.options);
    pageMs += performance.now() - t1;
    const there = await search(s.places, s.options);
    const why = differs(here, there);
    if (why) ok(false, `${s.what}${s.options.reversals ? '' : ', no turning round'}: ${why}`); else same++;
    points += here.coords.length;
    if (here.coords.length > s.places.length) onRails++;
  }
  clearTimeout(giveUp);
  const n = searches.length, took = performance.now() - t0;
  ok(same === n, `the same path from the worker as from the page's own search in ${same} of ${n} searches (${whole.length} whole trips, ${whole.filter(both).length} of them part passed; ${pairs.length} pairs of stops, ${Math.min(SNAPPED, pairs.length)} from a fixed track; ${sentBack.length} trains sent back, ${round.length} turning round, made up; ${searches.filter(s => !s.options.reversals).length} without the turn-round list of ${reversals.length} stations): every point, stop dot and straight count, ${points} points`);
  ok(onRails > n * 0.8, `${onRails} of ${n} paths follow the rails (more points than places): the comparison is not of straight lines`);
  ok(answers === n && search.offThread() && !warns.length, `every search answered by the worker itself: ${answers} of ${n} answers${warns.length ? `; path-async warned: ${warns.slice(0, 3).join(' | ')}` : ', no fall-back to the page'}`);
  // Would a field lost on the way show (as `actual` was until 2026-11-28)? The page's own search once more with the field
  // left out, in the searches that carry it (at most TRY of them): where no path changes, these searches cannot tell,
  // and that is said as "not checked" (tools/check.mjs names such a pass as partly checked), not as a fault of the worker.
  const TRY = 12;
  const lastPassed = s => s.places.findLastIndex(p => p.actual);
  const lost = [
    ['the passed mark (actual)', s => lastPassed(s) >= 0 && lastPassed(s) < s.places.length - 1 && !s.places[lastPassed(s)].stop, s => [s.places.map(({ actual, ...p }) => p), s.options]],
    ['the stops\' rings (mark)',s => s.places.some(p => p.stop && (p.mark.lon !== p.lon || p.mark.lat !== p.lat)), s => [s.places.map(({ mark, ...p }) => p), s.options]],
    ['the fixed track (snap)', s => s.places.some(p => p.snap), s => [s.places.map(({ snap, ...p }) => p), s.options]],
    ['the turn-round list (reversals)', s => Boolean(s.options.reversals) && s.places.length === 2, s => [s.places, {}]],
  ].map(([what, carries, without]) => {
    const tried = [...searches.filter(carries)].reverse().slice(0, TRY);   // (the made-up ones are last in the list: first here)
    return { what, tried: tried.length, shows: tried.filter(s => differs(s.here, pathOf(without(s)[0], net, without(s)[1]))).length };
  });
  const blind = lost.filter(l => !l.shows);
  console.log(`${blind.length ? 'note' : 'ok  '} a field lost on the way would change the path: ${lost.map(l => `${l.what} in ${l.shows} of ${l.tried} searches tried without it`).join(', ')}`);
  for (const l of blind) console.log(`note not checked: ${l.what} lost on the way: no path here changes without it, so these searches could not tell`);
  console.log(`     ${basename(file)}: the page's own searches ${Math.round(pageMs)} ms, with the worker's ${(took / 1000).toFixed(1)} s`);
  await finish();
}
