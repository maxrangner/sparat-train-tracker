// The public page's data: the fetcher's files (public-plan step 3; fetcher/files.mjs makes them, src/live-file.js is
// their format), from the site (data.spårat.app; one.com until 2026-12) (or the fetcher's own --serve on this computer for tests). No key, no Trafikverket.
//   - Every 5 s the newest finished live file (live-<slot>.json, slot = time / 5 s): every train's latest position,
//     the passings of the last 30 s, how the fetcher's two streams are doing, and the names of the other files.
//   - On opening, and when files were missed for more than 30 s (a sleeping phone, lost signal): the passings of the
//     last 90 minutes (the passings file + the newest passings-add), so no train misses its lateness or its stops.
//   - The planned routes (planned + planned-add), the stations (once a day), and on request the disruptions, today's
//     cancelled trains and today's arrivals (each the newest file the live file names).
//   - The phone's clock: file names come from the time, so a clock a few seconds off would ask for files that don't
//     exist yet. Each file says when it was made; the difference is learnt from them and the page's clock set by it.
// Codex's beta review (2026-11-18), fixed here: a file that failed is asked again (point 5: a 404 was kept for good,
// so a missed stations file left the page without names until the next day); every request has a time limit and
// the supporting files never hold up the next live file; when no live file is found (home down) the page asks less
// and less often, not 24 names every 5 s (point 6); paused while the page is hidden (pause/resume); a live file in a
// format newer than this page knows is not read, a file of any kind since 2026-12-16 (status 'outdated' for good,
// TODO 26); the time of the fetcher's last position
// report goes to onFile, so "no data" means no reports, not no files (point 7).
// Handlers as startTrainSource / startReplaySource: onRecords(records), onStatus({ mode, error }), onPassings(list),
// onPlanned(rows), plus onStations(Map) and onFile(fileTime, lastRecordAt) (a file came, even with no new reports;
// lastRecordAt: when the fetcher last got a position report, on its clock, or null from fetchers before 0.6.0).
import { trainOf, passingOf, plannedOf, rowsOf, LIVE_MS, FORMAT, HISTORY_MS, historySlot, historyName } from './live-file.js';
import { setClock } from './clock.js';
import { groupOf as tapGroup, groupsIn, GROUPS, withChanges, decodeRow, rowAcross, BOARD_BACK_MS } from './tap-files.js';

const READ_AT_MS = 2000;      // ask this long into each 5-s slot (the fetcher makes it at +0.05 s, uploads in ~0.5 s)
const GAP_MS = 30 * 1000;     // files missed for longer: read the passings files again
const PAUSED_MS = 30 * 1000;  // no new file for longer: "live data paused since …"
const KEEP_SEEN_MS = 3 * 3600 * 1000;
const ASK_MS = 15000;         // a request's time limit
const RETRY_MS = 30000;       // a file that failed is asked again after this, doubling each time up to RETRY_MAX_MS
const RETRY_MAX_MS = 5 * 60000;
// Nothing found (the fetcher stopped, the line down, the write cap reached; 2026-12-08, the review of the move: on
// Cloudflare every name asked that isn't there is a billed read, and an hour of a stopped fetcher made every open page
// ask ~1,140 of them, so a few hundred pages tripped the cost guard): wait this long before looking again, then
// LONG_WAIT_MS from the LONG_MISSES-th look on; each look asks only the names that have come since the last (at most 2).
const MISS_WAITS = [10000, 20000, 30000, 60000];
const LONG_MISSES = 10, LONG_WAIT_MS = 120000;
// The site may slow every page and app down (format-lock prep, 2026-12-16: for cost, or for Trafikverket's sake, without
// a new app): the live file's `every`, ms between reads, a whole number of 5-s slots, at most 20 s (the live file holds
// the last 30 s of passings and a page says "paused" after 30 s without a file: slower would lose both). FOREVER.
const EVERY_MAX_MS = 20000;
// The live file's feeds words this page knows (src/i18n.js mode); another is read as 'polling'.
const FEED_WORDS = ['starting', 'stream', 'reconnecting', 'polling', 'stopped', 'paused'];
export const everyIn = file => (Number.isInteger(file?.every) && file.every >= LIVE_MS && file.every <= EVERY_MAX_MS && file.every % LIVE_MS === 0 ? file.every : null);
// Told to wait (Cloudflare's 429, too many asks; 403, blocked): no asking at all for this long, doubling to HOLD_MAX_MS.
// Cloudflare's own answers carry no CORS headers (tools/cloudflare.mjs; the free plan can't add them), so a page mostly
// sees a block as no answer at all (a network error): NET_ERRS of those in a row after the site had answered hold too,
// shorter (a train's tunnel looks the same: NET_HOLD_MS doubling to NET_HOLD_MAX_MS). The code review of 2026-12-17,
// finding 3.
const HOLD_MS = 30000, HOLD_MAX_MS = 10 * 60000;
const NET_ERRS = 3, NET_HOLD_MS = 30000, NET_HOLD_MAX_MS = 2 * 60000;
// A file not there yet at a slower pace (`every` over 5 s: a slow upload, a clock a little ahead): asked again this
// much later, once a period, not a whole period later (the code review of 2026-12-17, finding 1).
const AGAIN_MS = 3000;
// Never a file from this phone's clock yet (a clock far off): the far look, 24 names back and FAR_AHEAD ahead, then
// the site's clock, at the first look and then every FAR_EVERY_MS (until 2026-12-08 every 4th look); the last file of a
// stopped fetcher (findLast) as often.
const FAR_EVERY_MS = 20 * 60000;
// The status's error when the data's address gives no answer at all before any file came, while the phone is online
// (2026-12-08, the review of the move: an ad blocker or a filtered network blocking data.spårat.app looked like Spårat
// down, "Something went wrong: Failed to fetch"): src/live/status.js says what to do.
export const DATA_BLOCKED = 'data blocked';
// A slow clock (TODO 41, 2026-11-21): the names come from this phone's clock and an older file still exists, so a
// clock 30 s slow found a 30-s-old file every time and never learnt better. When the newest name asked is there, the
// next names are tried too (1, 2, 4, 8, 16 ahead, until one is missing): once a minute while the site's clock (an
// answer's Date header) says this phone is more than AHEAD_BEHIND_MS behind, else every AHEAD_SLOW_MS (until
// 2026-12-08 once a minute for every clock: a name that can't be there yet, a billed read on Cloudflare, ~60 a
// viewer-hour; a missing name is a 404, never kept by the cache, tools/cloudflare.mjs). While nothing is found, the
// far look also tries names ahead (a clock up to 2.5 minutes slow; live files are kept a minute, so steps of 6 names
// can't jump over them).
const AHEAD_EVERY_MS = 60000, AHEAD_SLOW_MS = 10 * 60000, AHEAD_BEHIND_MS = 3000;
// A stopped fetcher's last file (findLast): back up to a day of history slots (the probes: slots back from the newest
// finished one).
const LAST_PROBES = [0, 1, 2, 4, 8, 16, 32, 64, 95];
const AHEAD_STEPS = [1, 2, 4, 8, 16];
const FAR_AHEAD = [6, 12, 18, 24, 30];

export function startFilesSource(base, { onRecords, onStatus, onPassings, onPlanned, onStations, onFile }) {
  base = base.replace(/\/?$/, '/');
  let names = {};               // kind -> newest file name (from the live file)
  const loaded = {};            // kind -> the name taken in last (planned, planned-add, stations)
  const cache = new Map();      // file name -> promise of its contents (names never change content); only files that came,
                                // and only while a kind's newest name is theirs (take), the planned and passings files
                                // only until they are taken in (done)
  const historyStore = new Map();   // the same for the day's history files (stop.history)
  const failed = new Map();     // file name -> { tries, at }: not there or not read; asked again after a growing wait
  const loading = {};           // 'passings' | 'planned' | 'stations' -> its promise while it is being taken in
  const trainSeen = new Map();  // train id -> time of its newest report taken in
  const goneSeen = new Set();   // train ids whose report taken in last said gone
  const passSeen = new Map();   // passing key|station|activity -> { time, minutes, brand, at (its file's time) }
  let lastFile = null;          // the newest live file taken in: { t, at (this computer's clock) }
  let lastSlot = -Infinity;     // its name's slot: the walk back stops before it (it is in already)
  let skew = 0;                 // the fetcher's clock minus this computer's (learnt from the files)
  const skewSamples = [];
  let siteClock = null;         // the newest answer's Date header: { d (the site's clock), at (this computer's) }
  let passFrom = 0, passTook = '';   // the live files' passings are whole from here on (the fetcher's clock); the files taken in last
  let needPassings = false, timer = null, stopped = false, paused = false, mode = 'starting', lastError = null, busy = false;
  let misses = 0;               // looks in a row that found no live file while none had come for 20 s
  let lead = 0;                 // slots past the clock's own where the newest live file was found (a slow clock), until
                                // learnClock has moved the page's clock by as much
  let aheadAt = 0;              // when to try the names ahead of the newest again (0: with the next look) ...
  let aheadSlowAt = Date.now() + AHEAD_SLOW_MS;   // ... and when, whatever the site's clock says
  let farAt = 0;                // when the far look (and findLast) last looked (0: never)
  let learnt = false;           // a file found by this phone's clock (not findLast's): the clock is known
  let topAsked = -Infinity;     // the newest live name asked by the clock (not ahead of it): a look while nothing is
                                // found asks only newer ones (the names ahead don't count: a page opened just before
                                // the fetcher's first file then asked nothing for 2.5 minutes; the check before main)
  let groups = GROUPS;          // how many tap groups (the newest live file's `groups`, src/tap-files.js groupOf)
  let every = LIVE_MS;          // ms between reads (the newest live file's `every`, everyIn above)
  let holdUntil = 0, holds = 0; // told to wait (429/403): nothing asked until then; holds in a row (the wait doubles)
  let holdNet = false;          // the hold is for network errors (a tap, a person waiting, still asks then)
  let heldAt = -Infinity;       // when the newest hold began: an answer to a request sent before it is the same burst
  let netErrs = 0, answered = false;   // network errors in a row; the site has answered (anything) since the start
  let netErrAt = -Infinity;     // when the last counted network error came: a request sent before it is the same moment
  let netDown = false;          // the newest news of the network was an error (the next answer starts the looks again)
  let again = false, againFor = null;  // ask once more AGAIN_MS later (the slot it was for: once a period)
  let tooNew = null;            // a file in a newer format was seen (why, for the status): the page says "update" from then on
  const off = () => stopped || paused;   // (checked between requests: a page hidden mid-look asks nothing more)

  const status = (m, error = null) => {
    if (tooNew) { m = 'outdated'; error = tooNew; }   // (a live file read after it doesn't take that back)
    if (m === mode && error === lastError) return;
    mode = m; lastError = error;
    onStatus({ mode: m, error, since: lastFile?.t ?? null });
  };
  // A file of any kind in a format newer than this page knows (since 2026-12-16; until then only the live file was
  // checked): not read (its rows could mean other things), and the page asks to be updated, for good. A break comes as
  // a second set of files beside the old (src/live-file.js, FORMAT), so a released app meeting one is a mistake there.
  const newer = (file) => {
    if (!file || typeof file !== 'object' || !((file.v ?? 1) > FORMAT)) return false;
    tooNew ??= `files in format ${file.v}, this page reads ${FORMAT}`;
    status('outdated');
    return true;
  };
  // (network: no answer at all, fetch's TypeError; a time limit is a TimeoutError)
  // (every answer and every network error counts here, for the holds: HOLD_MS, NET_ERRS above)
  // (several files are asked at the same time: their errors, or their 429s, are one trouble and count once, by when each
  // was asked. Until 2026-12-24 one blip with three files on their way made a hold, and a burst of 429s doubled the wait
  // once per file, up to 10 minutes; the last code review, findings 2 and 7)
  const ask = (name) => {
    const asked = Date.now();
    return fetch(base + name, { signal: AbortSignal.timeout(ASK_MS) }).then((r) => {
      answered = true; netErrs = 0;
      const back = netDown;
      netDown = false;
      if (r.status === 429 || r.status === 403) hold(false, asked);
      else {
        holds = 0;
        if (holdNet) holdUntil = 0;
        // The network is back, told by a tap's file: the live file at the next slot, not when the wait set earlier is
        // over (up to 2 minutes: the trains stood still beside a fresh board; finding 8 of the same review).
        if (back && !busy) { misses = 0; schedule(); }
      }
      return r;
    }, (e) => {
      if (e instanceof TypeError) {
        e.network = true;
        netDown = true;
        if (answered && asked > netErrAt) {
          netErrAt = Date.now();
          if (++netErrs >= NET_ERRS) { netErrs = 0; hold(true, asked); }
        }
      }
      throw e;
    });
  };
  const held = (now = false) => Date.now() < holdUntil && !(now && holdNet);
  // (err: it could not be read, not just missing: stop.history tells them apart)
  const fail = (name, err = false) => {
    const f = failed.get(name) ?? { tries: 0, at: 0 };
    failed.set(name, { tries: f.tries + 1, at: Date.now(), err });
  };
  // One file by name (null: not there, or asked again too soon after failing). Only what came is kept. now: asked for
  // a tap (a person waiting), so the wait after failing doesn't apply (until 2026-11-22 it did: after a tunnel the
  // board and card said "not ready yet" without asking, for up to 5 minutes; the code review of 2026-11-21, finding 6).
  // store: where it is kept (the day's history files have their own, so a day of them never pushes out what the live
  // page needs), and how many it holds.
  function get(name, now = false, store = cache, most = 400) {
    if (store.has(name)) return store.get(name);
    const f = failed.get(name);
    if (!now && f && Date.now() - f.at < Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** (f.tries - 1))) return Promise.resolve(null);
    if (held(now)) return Promise.resolve(null);   // (told to wait: nothing asked, nothing kept)
    const p = ask(name).then((r) => {
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`${name}: ${r.status}`);
      return r.json();
    }).then((v) => {
      if (v === null) { store.delete(name); fail(name); return null; }
      // (let go of and marked failed like every other failure: thrown here, the handler beside this one never saw it,
      // and the refused file stayed kept, never asked again; the code review of 2026-12-17, finding 5)
      if (newer(v)) { store.delete(name); fail(name); throw new Error('a newer format'); }
      failed.delete(name);
      return v;
    }, (e) => { store.delete(name); fail(name, true); throw e; });
    store.set(name, p);
    if (store.size > most) store.delete(store.keys().next().value);
    return p;
  }
  // A file that has been taken in is let go of (the review before version 1, r1's point 3: a page open for hours kept
  // every planned file it had read, megabytes each, a new one every 10 minutes and one of additions every minute, until
  // 400 newer files had pushed it out; nothing else freed them). Its rows are in the page by then and its name is
  // remembered (loaded), so it is not read again; passings wanted again after a break are asked again.
  const done = (name) => { cache.delete(name); };
  // The newest of a kind the live file names (null: not made yet, or not there now).
  const latest = kind => (names[kind] ? get(names[kind]) : Promise.resolve(null));

  // One live file, fetched without the cache (a 404 may exist a second later).
  async function live(slot) {
    const r = await ask(`live-${slot}.json`);
    const d = Date.parse(r.headers?.get?.('date') ?? '');   // the site's clock (whole seconds), for a phone clock far off
    if (Number.isFinite(d)) siteClock = { d, at: Date.now() };
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`live file: ${r.status}`);
    return r.json();
  }
  // (Cloudflare's rate limit or a block: every page asking again at once, every 5 s, keeps it going; 2026-12-16)
  // asked: when the request it answers was sent. Sent before the hold now running began: the same burst, nothing more
  // (but a 429 after network errors is a hold of its own: a tap doesn't ask through it).
  const hold = (net, asked) => {
    if (asked <= heldAt && (net || !holdNet)) return;
    heldAt = Date.now();
    const [first, most] = net ? [NET_HOLD_MS, NET_HOLD_MAX_MS] : [HOLD_MS, HOLD_MAX_MS];
    holdUntil = Math.max(holdUntil, Date.now() + Math.min(most, first * 2 ** holds) * (0.85 + 0.3 * Math.random()));
    holds++; holdNet = net;
  };

  // The fetcher's last live file when it has stopped (2026-12-02, the soft launch: a page opened then showed an empty map
  // and "something went wrong"). Nothing deletes a stopped fetcher's files, so its last minute of live files is still
  // on the site; where, the day's history files tell: one per 15 minutes while it ran, kept a day, every slot there
  // back from the newest. The newest of them: 9 names at once spread over the day (LAST_PROBES slots back), then
  // halving between the last missing and the first there. Then the live names from that slot's end to the end of the
  // next: the last minute of live files is kept (fetcher/files.mjs KINDS), and at every pace (`every`: 5, 10, 15, 20 s,
  // each a whole minute's share) a file is made on each whole minute, so the whole-minute names all at once meet one;
  // it says the pace, and halving on that pace's names finds the run's newest. (Until 2026-12-17 names 11 apart,
  // which met the last minute only at 5 s: the code review of 2026-12-17, finding 2.) At most ~36 names asked (HEAD,
  // a missing name a 404 one.com never keeps; 9 when the site has nothing at all), two files read. -> the live file,
  // or null (none found: as before).
  async function findLast() {
    const has = name => fetch(base + name, { method: 'HEAD', signal: AbortSignal.timeout(ASK_MS) }).then(r => r.ok, () => false);
    const nowT = Date.now() + skew, done = historySlot(nowT) - 1;
    const there = await Promise.all(LAST_PROBES.map(k => has(historyName(done - k))));
    const p = there.indexOf(true);
    if (p < 0) return null;
    let gone = p ? LAST_PROBES[p - 1] : -1, back = LAST_PROBES[p];   // (gone: missing; back: there)
    while (back - gone > 1) { if (off()) return null; const mid = (gone + back) >> 1; if (await has(historyName(done - mid))) back = mid; else gone = mid; }
    const hs = done - back;
    const lo = Math.floor(((hs + 1) * HISTORY_MS - 60000) / LIVE_MS);
    const hi = Math.min(Math.floor(nowT / LIVE_MS), Math.floor((hs + 2) * HISTORY_MS / LIVE_MS));
    const MINUTE = 60000 / LIVE_MS, probes = [];
    for (let s = hi - (hi % MINUTE); s >= lo; s -= MINUTE) probes.push(s);
    if (off()) return null;
    const got = await Promise.all(probes.map(s => has(`live-${s}.json`)));
    const i = got.indexOf(true);
    if (i < 0) return null;
    const base0 = probes[i];
    let file;
    try { file = await live(base0); } catch { return null; }
    if (!file) return null;
    const step = (everyIn(file) ?? LIVE_MS) / LIVE_MS;
    // (halving over the pace's names after it: at, past are counts of steps; at there, past taken as missing)
    let at = 0, past = Math.ceil((Math.min(base0 + MINUTE, hi + 1) - base0) / step);
    while (past - at > 1) { if (off()) return null; const mid = (at + past) >> 1; if (await has(`live-${base0 + mid * step}.json`)) at = mid; else past = mid; }
    if (!at) return file;
    try { return await live(base0 + at * step); } catch { return null; }
  }

  function learnClock(fileT) {
    // A file is typically read ~2.3 s after it was made: the fetcher's clock now is about fileT + 2.3 s.
    skewSamples.push(fileT + 2300 - Date.now());
    if (skewSamples.length > 9) skewSamples.shift();
    const s = [...skewSamples].sort((a, b) => a - b)[skewSamples.length >> 1];
    // The page's clock follows only a clear difference (more than 3 s, from at least three files): a clock moved back
    // and forth would make the trains jump.
    if (skewSamples.length >= 3 && Math.abs(s - skew) > 3000) {
      // The clock now covers what the names ahead were making up for.
      if (s > skew) lead = Math.max(0, lead - Math.round((s - skew) / LIVE_MS));
      skew = s;
      topAsked = -Infinity;   // (names by the old clock: a look while nothing is found would skip the right ones)
      setClock(Date.now() + skew);
    }
  }

  // The passings of the last 90 minutes: the newest passings file and, when the live file names one, the newest -add.
  // needPassings is cleared only when every file named was read (one that failed is tried again with the next file) and
  // they reach to where the live files' own passings begin (passFrom): the -add file can be a minute old or more, the
  // live file holds 30 s, and what came between was in neither, so those trains kept an old lateness until their next
  // station (the last code review, 2026-12-24, finding 6). Until then the next -add file is read too.
  async function takePassings() {
    const lists = [], read = [], both = `${names.passings}|${names['passings-add']}`;
    if (both === passTook) return;   // (in already; waiting for a newer one)
    for (const kind of ['passings', 'passings-add']) {
      const name = names[kind];
      if (!name) continue;
      let f = null;
      try { f = await get(name); } catch (e) { console.warn('passings file:', e.message); }
      if (!f) return;
      lists.push(f);
      read.push(name);
    }
    passTook = both;
    if (Math.max(...lists.map(f => f.t ?? Infinity)) >= passFrom) { needPassings = false; passTook = ''; read.forEach(done); }
    const out = [];
    for (const f of lists) for (const p of rowsOf(f.passings, passingOf)) addPassing(p, out, f.t);
    if (out.length) onPassings?.(out);
  }
  // One row per train, station and activity, the newest, as the fetcher keeps them (fetcher/state.mjs addPassings).
  // Until 2026-12-05 the time was in the key and the first row won: when Trafikverket corrected a planned time (passed
  // 10:06, planned 10:00 then 10:05) an open page kept "6 min late" while a page opened later said 1 (Codex's point 13
  // before version 1). A row that says something else than the one taken replaces it and is passed on; the same row
  // again is not. at: the time of the file it came in: a file older than the one the row was taken from (the passings
  // file of the last 90 minutes, read after the first live file) holds an older state and never replaces it.
  function addPassing(p, out, at) {
    at = Number.isFinite(at) ? at : 0;
    const k = `${p.key}|${p.station}|${p.activity}`;
    const had = passSeen.get(k);
    if (had) {
      if (at < had.at) return;
      had.at = at;
      if (had.time === p.time && had.minutes === p.minutes && had.brand === p.brand) return;
    }
    passSeen.set(k, { time: p.time, minutes: p.minutes, brand: p.brand, at });
    out.push(p);
  }
  async function takePlanned() {
    for (const kind of ['planned', 'planned-add']) {
      const name = names[kind];
      if (!name || loaded[kind] === name) continue;
      try {
        const f = await get(name);
        if (!f) continue;   // not there now: asked again later (get's wait)
        const rows = rowsOf(f.rows, plannedOf, f.brands);   // (read before it counts as taken in: 2026-12-16)
        loaded[kind] = name;
        done(name);
        onPlanned?.(rows);
      } catch (e) { console.warn('planned file:', e.message); }
    }
  }
  async function takeStations() {
    const name = names.stations;
    if (!name || loaded.stations === name) return;
    try {
      const f = await get(name);
      if (!f) return;
      loaded.stations = name;
      onStations?.(new Map((Array.isArray(f.stations) ? f.stations : []).filter(st => st && typeof st.sig === 'string').map(st => [st.sig, st])));
    } catch (e) { console.warn('stations file:', e.message); }
  }
  // Each kind at most once at a time, and never awaited by the live file's reading.
  function once(kind, fn) {
    if (loading[kind]) return;
    loading[kind] = fn().finally(() => { loading[kind] = null; });
  }

  // frozen: the last live file of a fetcher that has stopped (findLast): its trains shown as the data stopped, the page's
  // clock not learnt from it, "paused since" its time at once; the looking goes on as when nothing is found.
  function take(file, frozen = false) {
    // A format newer than this page knows: not read (newer, above).
    if (newer(file)) return false;
    const gap = lastFile ? file.t - lastFile.t : Infinity;
    lastFile = { t: file.t, at: frozen ? -Infinity : Date.now() };
    if (!frozen) { learnClock(file.t); learnt = true; }
    // (a kind the file doesn't name keeps its last name: a restarted fetcher names only what it has sent itself, so for a
    // minute or two every open page lost cards, boards and the number search; the files are still on the site. The
    // review before version 1, 2026-12-04)
    // (a kind's older file is let go of when the live file names a newer one: everything is asked by its kind's newest
    // name, so nothing can ask for the old one again; a read of it on its way still gets its answer. r1's point 3)
    for (const [kind, name] of Object.entries(file.files ?? {})) {
      if (names[kind] && names[kind] !== name) { cache.delete(names[kind]); failed.delete(names[kind]); }
    }
    names = { ...names, ...(file.files ?? {}) };
    groups = groupsIn(file) ?? groups;
    every = everyIn(file) ?? LIVE_MS;
    // (its reports moved to now, as if the data had just stopped: the map's own "no data" then brakes every train to a
    // stop where it is and greys it; at their own times they were too old to show, over 15 minutes)
    const shift = frozen ? Date.now() + skew - file.t : 0;
    const records = [];
    for (const r of rowsOf(file.trains, trainOf, file.t)) {   // (a row it can't read: left out, src/live-file.js)
      const had = trainSeen.get(r.id);
      // (a report that says gone is taken whatever its time, once: the fetcher takes it, fetcher/state.mjs addRecords,
      // and when it carries the very time of the train's last position (how often: not measured) the train stayed on
      // an open page until its own timeout. Codex's point 12 before version 1. And one that says "back" at the time
      // it went.)
      const turned = r.gone !== goneSeen.has(r.id) && (r.gone || r.time === had);
      if (had !== undefined && r.time <= had && !turned) continue;
      trainSeen.set(r.id, r.time);
      if (r.gone) goneSeen.add(r.id); else goneSeen.delete(r.id);
      records.push(frozen ? { ...r, time: r.time + shift } : r);
    }
    if (records.length) onRecords(records, frozen ? { frozen } : undefined);
    onFile?.(file.t, file.feeds?.lastRecordAt ?? null, frozen);
    if (frozen) {
      const fresh = [];
      for (const p of rowsOf(file.passings, passingOf)) addPassing(p, fresh, file.t);
      if (fresh.length) onPassings?.(fresh);
      status('paused');
      needPassings = true;
      if (names.passings) once('passings', takePassings);
      once('planned', takePlanned);
      once('stations', takeStations);
      return true;
    }
    const fresh = [];
    for (const p of rowsOf(file.passings, passingOf)) addPassing(p, fresh, file.t);
    if (fresh.length) onPassings?.(fresh);
    // (a word this page doesn't know, from a later fetcher: 'polling', the yellow "not streaming" look, never the word itself
    // on the pill; format-lock prep, 2026-12-16)
    const said = file.feeds?.positions ?? 'stream', m = FEED_WORDS.includes(said) ? said : 'polling';
    status(m === 'starting' ? 'starting' : m);
    // The first file, or back after missing some: the passings of the last 90 minutes. Until the fetcher has made its
    // passings file (it was just started too), asked again with each live file.
    if (gap > GAP_MS) { needPassings = true; passFrom = file.t - GAP_MS; passTook = ''; }   // (GAP_MS: what a live file holds)
    if (needPassings && names.passings) once('passings', takePassings);
    once('planned', takePlanned);
    once('stations', takeStations);
    return true;
  }

  async function tick() {
    if (busy || stopped || paused) return;
    busy = true;
    let found = false, lost = false, top = null;
    again = false;
    try {
      const at = Date.now() + skew;
      const slot = Math.floor((at - 1500) / LIVE_MS) + lead;
      let file = null, took = null;   // took: the slot of the file found
      // The newest finished file; on a 404 one and two names back. With nothing for 20 s (lost): the newest two names,
      // only those not asked before (MISS_WAITS above). The clock not known yet (a clock far off): up to two minutes
      // back on the first look and every FAR_EVERY_MS after. At a slower pace (`every`) only its names (step slots
      // apart, from the whole minute: fetcher/main.mjs liveTick) are made, so only they are asked (until 2026-12-17
      // the names one and two slots back, never made then: a page that missed one read waited a whole period more,
      // 40 s at 20 s, and said "paused"; the code review of 2026-12-17, finding 1).
      lost = !lastFile || Date.now() - lastFile.at > 15000 + every;
      const far = lost && !learnt && Date.now() - farAt >= FAR_EVERY_MS;
      if (far) farAt = Date.now();
      const back = far ? 24 : lost ? 2 : 3;
      const step = far ? 1 : every / LIVE_MS;   // (the far look: every name, the pace not known yet)
      top = slot - (((slot % step) + step) % step);
      // (never back to the last file's own name or past it: from 20 s after it, each look asked every name back to it, up
      // to 24 a look every 5 s, 290 requests in 100 s instead of 20, from every open page at once; the review before
      // version 1, 2026-12-04)
      for (let k = 0; k < back && !file && top - k * step > lastSlot && !off(); k++) {
        const s = top - k * step;
        if (lost && !far && s <= topAsked) continue;
        topAsked = Math.max(topAsked, s);
        file = await live(s); if (file) took = s;
      }
      if (file && took < top && lead) lead = Math.max(0, lead - (top - took));   // the names ahead went too far
      // The names ahead (a slow clock, see AHEAD_STEPS).
      const behind = siteClock && Date.now() - siteClock.at < 10000 && siteClock.d + 500 - siteClock.at - skew > AHEAD_BEHIND_MS;
      if (file && took === top && Date.now() >= aheadAt && (behind || Date.now() >= aheadSlowAt)) {
        for (const j of AHEAD_STEPS) {
          if (off()) break;
          const f = await live(top + j * step);
          if (!f) break;
          file = f; took = top + j * step;
        }
        aheadAt = took === top ? Date.now() + AHEAD_EVERY_MS : 0;   // found newer: on with the next look
        if (took === top) aheadSlowAt = Date.now() + AHEAD_SLOW_MS;
      } else if (!file && far) {
        for (const j of FAR_AHEAD) {
          if (off()) break;
          file = await live(slot + j);
          if (file) { took = slot + j; aheadAt = 0; break; }
        }
        // Still nothing: a clock more than about two minutes off (set by hand) never found a file and the map stayed
        // "paused" (TODO 62, 2026-11-22). The site's own clock (an answer's Date header, ±1 s) sets this page's
        // roughly; the files then fine-tune it (learnClock). The fetcher and the site keep the right time.
        if (!file && siteClock && Date.now() - siteClock.at < 10000) {
          const s = siteClock.d + 500 - siteClock.at;
          if (Math.abs(s - skew) > 60000) { skew = s; skewSamples.length = 0; lead = 0; setClock(Date.now() + skew); misses = 0; topAsked = -Infinity; }
        }
      }
      if (file && took > slot) lead += took - slot;
      // (found: a newer file; the one already in counts as nothing found, so the looks slow down: 10, 20, 30 s)
      found = Boolean(file && (!lastFile || file.t > lastFile.t));
      if (found) { take(file); lastSlot = took; }
      // Never a live file, and none in the last two minutes: the fetcher has stopped. Its last one, frozen (findLast).
      else if (!file && !lastFile && far && !off()) {
        const last = await findLast();
        if (last && !lastFile) take(last, true);
      }
      if (mode === 'outdated') return;
      if (lastFile && Date.now() - lastFile.at > PAUSED_MS) status('paused');
      else if (!lastFile && Date.now() - startedAt > PAUSED_MS) status('paused', 'no live file found');
    } catch (e) {
      console.warn('files:', e.message);
      const blocked = !lastFile && e.network === true && globalThis.navigator?.onLine !== false;
      if (!lastFile || Date.now() - lastFile.at > PAUSED_MS) status('paused', blocked ? DATA_BLOCKED : e.message);
    } finally {
      busy = false;
      misses = found || !(!lastFile || Date.now() - lastFile.at > 15000 + every) ? 0 : misses + 1;
      // (the period's file not there yet at a slower pace: once more AGAIN_MS later, finding 1 above)
      if (!found && !lost && !misses && every > LIVE_MS && top !== null && againFor !== top && !off()) { again = true; againFor = top; }
    }
    // Forget what is long past (the lists only grew; train ids carry their day, so an old one never comes back).
    const old = Date.now() + skew - KEEP_SEEN_MS;
    if (passSeen.size > 20000) for (const [k, v] of passSeen) if (v.time < old) passSeen.delete(k);
    if (trainSeen.size > 2000) for (const [k, t] of trainSeen) if (t < old) { trainSeen.delete(k); goneSeen.delete(k); }
  }
  function schedule() {
    if (stopped || paused) return;
    clearTimeout(timer);
    let wait;
    if (misses) wait = (misses >= LONG_MISSES ? LONG_WAIT_MS : MISS_WAITS[Math.min(misses, MISS_WAITS.length) - 1]) * (0.85 + 0.3 * Math.random());
    else if (again) wait = AGAIN_MS;
    else {
      // (on the site's pace: READ_AT_MS into each `every`, which starts on a whole minute as the 5-s slots do)
      const at = Date.now() + skew;
      wait = (every - (at % every) + READ_AT_MS) % every || every;
    }
    wait = Math.max(wait, holdUntil - Date.now());
    nextAt = Date.now() + wait;
    timer = setTimeout(async () => { await tick(); schedule(); }, wait);
  }

  let nextAt = null;   // when the next read is due (this phone's clock), for the connection screen's countdown
  const startedAt = Date.now();
  onStatus({ mode: 'starting' });
  tick().then(schedule);

  const stop = () => { stopped = true; clearTimeout(timer); };
  // Back from the background: read at once (missed passings come with the next file, when the gap was over 30 s).
  stop.restart = () => { if (!paused && Date.now() >= holdUntil) tick(); };
  // Hidden (another app in front, the phone locked): no requests at all; back: one read at once, then the usual pace.
  stop.pause = () => { paused = true; clearTimeout(timer); };
  stop.resume = () => {
    if (!paused || stopped) return;
    paused = false;
    misses = 0;
    aheadAt = 0;
    (held() ? Promise.resolve() : tick()).then(schedule);   // (told to wait: not before then, HOLD_MS above)
  };
  stop.latest = latest;
  // The day (build plan part 4, 2026-11-22): the history files of the 15-minute slots from `from` to `to` (the page's
  // clock), only finished ones (the slot running now is not made yet). -> { slots: [{ slot, t (its start), rows (the
  // file's train rows, src/live-file.js historyOf) or null (no file: a gap; or it could not be read, error) }], upTo
  // (the end of the last finished slot) }. Kept in their own store (a day + yesterday evening: 110), so the live
  // page's files stay; a slot not there is asked again after get's growing wait.
  stop.history = async (from, to) => {
    const done = historySlot(Date.now() + skew) - 1;   // the newest finished slot
    const first = historySlot(from), last = Math.min(historySlot(to), done);
    const want = [];
    for (let slot = first; slot <= last; slot++) want.push(slot);
    const slots = await Promise.all(want.map(async (slot) => {
      try {
        const name = historyName(slot), f = await get(name, false, historyStore, 110);
        // (nothing because the reader was told to wait, or a read failed a moment ago: an error, asked again later, not
        // "no file", which stayed a striped gap for the visit; the last code review, 2026-12-24, finding 1)
        if (!f && (held() || failed.get(name)?.err)) return { slot, t: slot * HISTORY_MS, rows: null, error: 'not asked now' };
        return { slot, t: slot * HISTORY_MS, rows: f?.trains ?? null, ...(f ? { every: f.every } : {}) };
      } catch (e) { return { slot, t: slot * HISTORY_MS, rows: null, error: e.message }; }
    }));
    return { slots, upTo: (done + 1) * HISTORY_MS };
  };
  // For taps (filesTapAsker): the newest file of a kind, asked at once even if it failed a moment ago.
  stop.groups = () => groups;
  stop.every = () => every;   // (ms between reads: the connection screen says it, the code review of 2026-12-17, finding 6)
  stop.latestNow = kind => (names[kind] ? get(names[kind], true) : Promise.resolve(null));
  stop.nextAt = () => (paused || stopped || misses ? null : nextAt);
  stop.pausedSince = () => (mode === 'paused' ? lastFile?.t ?? null : null);
  // For tools/files-check.mjs: how much the reader keeps.
  stop.sizes = () => ({ cache: cache.size, history: historyStore.size, failed: failed.size, trainSeen: trainSeen.size, passSeen: passSeen.size });
  return stop;
}

// Taps from the fetcher's files (plan step 4, 2026-11-17; src/tap-files.js, fetcher/timetable.mjs): the same four
// questions as src/trafikverket.js asks Trafikverket, answered from the newest files the live file names, in
// Trafikverket's own answer shape, so the card, board, search and messages read them as before. asOf: when the
// answer's newest file was made (the card and board say "updated" when it is older than 2 minutes).
// Since 2026-12-05 (v1 review, Codex's point 3) the tap files say when the fetcher's timetable was last known good
// (their asOf field, fetcher/tap-round.mjs): the file's own time while Trafikverket's timetable changes come, an
// older one when they are stuck while the files go on being made (until then a board said its times were current).
// That is the answer's time; a file without the field (an older fetcher) gives its own time, as before. The station
// messages' file already says when Trafikverket last answered them (`at`): used the same way.
// (the first of the files that has a time: the changes file, else the group's own, as before)
const asOfOf = (...files) => { const f = files.find(x => x?.t != null) ?? {}; return Number.isFinite(f.asOf) && f.asOf < f.t ? f.asOf : f.t; };
// latest(kind) -> Promise of the newest file of that kind (null: none yet); at() -> the page's clock.
const byPlanned = (a, b) => Date.parse(a.AdvertisedTimeAtLocation) - Date.parse(b.AdvertisedTimeAtLocation);
// The rows of several files put over each other, in the order given (the newest state last): src/tap-files.js
// withChanges for more than two files, the same row found by the same marks.
function overlay(files, keep) {
  const out = new Map();
  for (const f of files) for (const r of Array.isArray(f?.r) ? f.r : []) {
    if (!Array.isArray(r) || !keep(r, f)) continue;
    const a = decodeRow(r, f.d ?? [], f.b);   // (null: a row it can't read, left out; src/tap-files.js)
    if (a) out.set(rowAcross(r, f), a);
  }
  return [...out.values()];
}
// groupsNow(): how many tap groups (the live file says; src/tap-files.js groupOf).
export function filesTapAsker(latest, at, groupsNow = () => GROUPS) {
  const groupOf = s => tapGroup(s, groupsNow());
  const need = async kind => {
    const f = await latest(kind);
    if (!f) throw new Error('the timetable is not ready yet; try again in a minute');
    return f;
  };
  return async (kind, p) => {
    const now = at();
    if (kind === 'messages') {
      const f = await need('messages');
      return { asOf: Number.isFinite(f.at) && f.at < f.t ? f.at : f.t, TrainStationMessage: f.messages.filter(m => m[0] === p.sig && (!m[2] || Date.parse(m[2]) < now) && (!m[3] || Date.parse(m[3]) > now))
        .map(m => ({ LocationCode: m[0], FreeText: m[1], StartDateTime: m[2], EndDateTime: m[3], Status: m[4] })) };
    }
    // The changes file is asked for at once, beside the kind's own file, not before it (Max's pick, 2026-12-08: a card
    // waited for the two one after the other; on Cloudflare a file's first fetch takes ~150 ms, so ~0.3 s and a flicker
    // of the loading tile). Its failure still fails the answer, as before (the catch only keeps it from being unheard).
    const addP = latest('taps-add'); addP.catch(() => {});
    if (kind === 'day') {
      // A station's whole day (fetchStationDay): its group's day file (since 2026-11-21); from a server that makes none
      // yet, its board file (the next trains only: partial).
      // The night after too (p.over: My trains, v1 review r5-3, 2026-12-05): the day file holds only rows planned on the
      // day it was made, so the 23:41 that arrives 00:19 had no arrival and the 00:05 could not be picked at 23:55. The
      // station's board file holds its next trains not yet gone whatever their day (fetcher/timetable.mjs board: 80 a
      // direction), so its rows are put over the day file's (the older file first; the changes last, as before).
      // Not there: a train after midnight further on than the station's next 80, and (asked after midnight for the day
      // before, p.day: a change pinned yesterday) yesterday's trains that are gone: no file by station holds them.
      const act = p.act === 'Avgang' ? 'D' : 'A';
      const dayFile = await latest(`day-${groupOf(p.sig)}`).catch(() => null);
      const board = dayFile ? (p.over ? await latest(`board-${groupOf(p.sig)}`).catch(() => null) : null) : await need(`board-${groupOf(p.sig)}`);
      const g = dayFile ?? board, add = await addP;
      const files = [dayFile, board].filter(Boolean).sort((a, b) => (a.t ?? 0) - (b.t ?? 0));
      const rows = overlay([...files, add], r => r[3] === p.sig && r[4] === act).filter(a => a.Advertised && !a.Deleted).sort(byPlanned);
      return { asOf: asOfOf(add, g), partial: !dayFile, TrainAnnouncement: rows };
    }
    if (kind === 'board') {
      // Every row of the station from BOARD_BACK_MS back (4 h: a very late train still shows): fetchBoard
      // (src/trafikverket.js) drops the trains that are gone and then takes the next n. (Cut to n × 4 here first, a busy
      // station's board could come out empty: Codex's beta review point 2; Malmö C at midday 2026-11-18 showed 8 of 12,
      // and 0 with the board set to 8 or 4 rows.)
      const [g, add] = await Promise.all([need(`board-${groupOf(p.sig)}`), addP]), act = p.act === 'Avgang' ? 'D' : 'A';
      const rows = withChanges(g, add, r => r[3] === p.sig && r[4] === act)
        .filter(a => a.Advertised && !a.Deleted && Date.parse(a.AdvertisedTimeAtLocation) > now - BOARD_BACK_MS).sort(byPlanned);
      return { asOf: asOfOf(add, g), TrainAnnouncement: rows };
    }
    // route (by public or internal number) and train (the number search): the train's group, by its public number
    // (an internal number finds it in the index).
    const day = p.date ?? p.day;
    let number = kind === 'train' || p.by === 'number' ? String(p.number ?? p.value) : null, op = number ? null : String(p.value);
    const groupKey = number ?? (await latest('taps-index'))?.ops?.[op] ?? op;
    const [g, add] = await Promise.all([need(`card-${groupOf(groupKey)}`), addP]);
    const rows = withChanges(g, add, (r, f) => (number ? r[1] === number : r[0] === op) && String(f.d[r[2]] ?? '').slice(0, 10) === day).sort(byPlanned);
    return { asOf: asOfOf(add, g), TrainAnnouncement: rows };
  };
}
