// Spårat's fetcher: the one program that talks to Trafikverket for the public version. It follows the two live
// streams (positions, passings), asks the slower lists itself (planned routes, disruptions, stats, stations) once for
// everyone, keeps it all in memory, and every 5 s makes a small file for the pages (fetcher/files.mjs). The files go to
// Cloudflare R2 (--upload, fetcher/upload.mjs; one.com until 2026-12) and/or are handed out on this computer (--serve). Nothing is written to disk
// but, with --state-dir (below), the stops taken out of trains' plans and the quarter of the day being gathered.
// It uses the page's own Trafikverket code (src/trafikverket.js, src/trains-source.js), so both ask the same things.
//
// Run (Node 22 or newer, Windows or Linux):
//   node fetcher/main.mjs --env <settings file> [--serve 8090] [--status 8091] [--upload] [--minutes N] [--replay <recording>] [--state-dir <folder>]
// --replay: plays a recording from data/ instead of the two streams, times moved to now (fetcher/replay.mjs), for
// checking the page that reads the files; no key needed (with one, stations, disruptions and stats are still asked).
// Settings file (KEY=value lines, never in git; fetcher/example.env shows them): TRV_KEY (or VITE_TRV_KEY), and for
// --upload R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY (a key that opens the bucket sparat-data). On Linux it runs as a service:
// fetcher/sparat-fetcher.service. Logs go to the console (the service's journal): errors, changes, a status line
// every 10 minutes.
import { readFileSync, existsSync } from 'node:fs';
import { NodeEventSource, kindOf } from './event-source.mjs';
import { setKey, followPassings, fetchPlannedRoutes, fetchDisruptions, fetchCancelledToday, fetchDayArrivals, fetchStations } from '../src/trafikverket.js';
import { followPositions } from '../src/trains-source.js';
import { swedishDay, swedishMidnight } from '../src/clock.js';
import { createState } from './state.mjs';
import { createShelf, buildLive, buildPassings, buildPlanned, buildArrivals, lateKinds, LIVE_MS, useTuning } from './files.mjs';
import { readTuning } from './tuning.mjs';
import { createHistory, KEPT_NAME } from './history.mjs';
import { serve, serveStatus } from './serve.mjs';
import { startReplay } from './replay.mjs';
import { createTimetable } from './timetable.mjs';
import { createDeleted } from './deleted.mjs';
import { askRoutes as askRoutesOnce, MAX_BACK_MS } from './ask-routes.mjs';
import { createTapRound } from './tap-round.mjs';
import { FORMAT } from '../src/live-file.js';

globalThis.EventSource ??= NodeEventSource;
const MIN = 60000;

// ---------- settings ----------
const args = process.argv.slice(2);
const arg = (name, dflt = null) => { const i = args.indexOf(name); return i < 0 ? dflt : args[i + 1]; };
const envPath = arg('--env', process.env.SPARAT_ENV ?? 'fetcher.env');
function readEnv(path) {
  if (!existsSync(path)) return {};
  const out = {};
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}
const cfg = { ...readEnv(envPath), ...Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(TRV_|R2_|COUNT_|TUNE_)/.test(k))) };
// The self-check (fetcher/self-check.mjs) runs first and alone: nothing else starts, then it exits (78 or 79).
//   --self-check outside|inside, or --self-check-file <path> (the service: inside, when that file exists)
{
  const where = args.includes('--self-check') ? arg('--self-check') : arg('--self-check-file') && existsSync(arg('--self-check-file')) ? 'inside' : null;
  if (where) {
    const { selfCheck } = await import('./self-check.mjs');
    process.exit(await selfCheck(where === 'inside' ? 'inside' : 'outside', cfg, args));
  }
}
const KEY = cfg.TRV_KEY ?? cfg.VITE_TRV_KEY;
const replayName = arg('--replay');
if (!KEY && !replayName) { console.error(`no key: put TRV_KEY=... in ${envPath} (or give --env <file>)`); process.exit(2); }
if (KEY) setKey(KEY);
// The rhythms the settings may change (fetcher/tuning.mjs; TUNE_ lines): taken in once, at the start.
const tuning = readTuning(cfg, (...a) => console.log(...a));
useTuning(tuning);
const servePort = arg('--serve') ? Number(arg('--serve')) : null;
const minutes = arg('--minutes') ? Number(arg('--minutes')) : null;

// Times in the log are this computer's local time (as the Linux journal shows them).
const log = (...a) => console.log(new Date(Date.now()).toLocaleString('sv-SE', { timeZone: 'Europe/Stockholm' }), ...a);   // (Swedish time whatever the PC's zone)

// ---------- load on Trafikverket, counted ----------
// Counted from the start (the monitor, monitor/main.mjs, takes the differences): questions, streams opened, bytes
// received (questions' answers unpacked + the streams), "too many requests" answers, failed questions.
// bytesBy (2026-12-13, TODO 126: on 10 Dec 7.5 GB came in a day, 5 times normal, and the total alone could not tell
// from where): the same bytes by kind, "ask <what>" or "stream <what>", <what> = the question's object type and the
// name its first filter compares (kindOf), a stream by the question that gave its address. Counted from the start.
const load = { asks: 0, streams: 0, since: Date.now(), askBytes: 0, refused: 0, failed: 0, bytesBy: {} };
const addBytes = (kind, n) => { load.bytesBy[kind] = (load.bytesBy[kind] ?? 0) + n; };
const streamKinds = new Map();   // a stream's address -> the kind of the question that gave it (the newest 20 kept)
NodeEventSource.onBytes = (url, n) => addBytes(`stream ${streamKinds.get(url) ?? 'unknown'}`, n);
const realFetch = globalThis.fetch;
let offlineUntil = 0;   // --test-breaks: a pretend lost internet
globalThis.fetch = (url, opts) => {
  if (!String(url).includes('trafikverket.se')) return realFetch(url, opts);
  if (Date.now() < offlineUntil) { load.failed++; return Promise.reject(new Error('test break: no internet')); }
  const isAsk = opts?.method === 'POST';
  if (isAsk) load.asks++; else load.streams++;
  const kind = isAsk ? kindOf(opts.body) : null, givesStream = isAsk && /sseurl="true"/.test(String(opts.body ?? ''));
  return realFetch(url, opts).then(res => {
    if (res.status === 429) load.refused++;
    else if (!res.ok) load.failed++;
    // A question's answer is counted from a copy (a stream is counted as it is read: NodeEventSource.bytes).
    if (isAsk) res.clone().arrayBuffer().then(b => {
      load.askBytes += b.byteLength;
      addBytes(`ask ${kind}`, b.byteLength);
      if (givesStream) {
        const sse = /"SSEURL"\s*:\s*"([^"]+)"/.exec(new TextDecoder().decode(b))?.[1];
        if (sse) { streamKinds.set(sse.replace(/\\\//g, '/'), kind); if (streamKinds.size > 20) streamKinds.delete(streamKinds.keys().next().value); }
      }
    }, () => {});
    return res;
  }, e => { load.failed++; throw e; });
};

// ---------- memory, files, outputs ----------
const state = createState();
let uploader = null;
const shelf = createShelf({ onAdd: (name, f) => uploader?.add(name, f), onRemove: (name, f) => uploader?.remove(name, f) });
const uploadLib = args.includes('--upload') ? await import('./upload.mjs') : null;
// (the day's write count and the history files not yet sent kept in --state-dir over a restart: fetcher/upload.mjs)
if (uploadLib) uploader = uploadLib.createUploader(cfg, log, { keep: name => Boolean(shelf.get(name)), writeCap: tuning.writeCap,
  stateDir: !replayName ? arg('--state-dir') : null });
// The viewer count (2026-11-23; fetcher/viewers.mjs): its lines read from the count's Worker (count/worker.mjs,
// fetcher/count-reader.mjs; since 2026-12-07, until then count/i.php's day files over SFTP), when COUNT_URL is set.
// A setting half filled in (the address without its key, or the other way round) no longer stops the fetcher (it was
// restarted every 5 s, nothing uploaded; 2026-12-08, the review of the move): it runs without the count, says why in
// the log, and the status's viewers.error tells the monitor.
let viewers = null, viewersSetting = null;
if (cfg.COUNT_URL || cfg.COUNT_SECRET) {
  const [{ createViewers }, { createCountReader }] = await Promise.all([import('./viewers.mjs'), import('./count-reader.mjs')]);
  try {
    const reader = createCountReader(cfg);
    viewers = createViewers({ read: (day, from) => reader.read(day, from), log });
  } catch (e) {
    viewersSetting = `not counted: ${e.message} (both COUNT_URL and COUNT_SECRET are needed)`;
    log(`viewers: ${viewersSetting}`);
  }
}
const feeds = { positions: { mode: 'starting', since: Date.now() }, passings: { mode: 'starting', since: Date.now() }, lastRecordAt: null,
  newestReport: null };   // the newest position report's own time
const startedAt = Date.now();
// The newest file of each kind: its name and size (as uploaded, and gzip as a viewer gets it).
const sizes = () => Object.fromEntries(Object.entries(shelf.names()).map(([kind, name]) => {
  const f = shelf.get(name);
  return [kind, { name, bytes: f?.json.length ?? 0, gz: f?.gz.length ?? 0 }];
}));
// The kinds this fetcher makes (as the timers below make them: those asked of Trafikverket only with a key, the tap
// files' only with a timetable), so one never made since the start is told as late too (fetcher/files.mjs lateKinds).
const makes = () => ['passings', 'passings-add', 'planned', 'planned-add', 'daysum',
  ...(KEY ? ['disruptions', 'stats', 'arrivals', 'arrivals-add', 'stations'] : []), ...(timetable ? ['taps-add', 'taps-index', 'messages'] : [])];
const status = () => ({ now: Date.now(), up: Math.round(process.uptime()), pid: process.pid, startedAt, feeds, state: state.sizes(),
  load: { ...load, streamBytes: NodeEventSource.bytes }, files: shelf.names(), late: lateKinds(shelf.names(), Date.now(), { since: startedAt, expect: makes() }), sizes: sizes(), upload: uploader?.stats() ?? null,
  memoryMB: Math.round(process.memoryUsage().rss / 1e6), cpu: process.cpuUsage(), taps: timetable?.stats() ?? null, viewers: viewers?.status() ?? (viewersSetting ? { at: null, error: viewersSetting, days: [], hours: [] } : null),
  history: dayHistory.status(Date.now()),
  tuning: { liveS: tuning.liveS, tapRoundS: tuning.tapRoundS, addsS: tuning.addsS, writeCap: tuning.writeCap, set: tuning.set, refused: tuning.refused } });   // (the last day's quarters without a history file: the monitor's daily mail)
const server = servePort ? serve(shelf, servePort, status) : null;
if (server) log(`files on http://localhost:${servePort}/ (status: /status)`);
// --status 8091: only the status, only on this computer (127.0.0.1), for the monitor (monitor/main.mjs).
// --status-socket <path>: the same on a local socket file instead (the Linux service: /run/sparat/status.sock).
const statusAt = arg('--status-socket') ?? (arg('--status') ? Number(arg('--status')) : null);
const statusServer = statusAt ? serveStatus(statusAt, status) : null;
if (statusServer) log(typeof statusAt === 'number' ? `status on http://127.0.0.1:${statusAt}/status (this computer only)` : `status on the local socket ${statusAt}`);

// ---------- the two live streams ----------
const onFeed = name => s => {
  const f = feeds[name];
  if (s.mode !== f.mode || s.error) log(`${name}: ${s.mode}${s.error ? ` (${s.error})` : ''}`);
  if (s.mode !== f.mode) { f.mode = s.mode; f.since = Date.now(); }
};
const onPositionRecords = rs => {
  state.addRecords(rs, Date.now()); feeds.lastRecordAt = Date.now();
  for (const r of rs) if (r.time > (feeds.newestReport ?? 0) && r.time <= Date.now() + MIN) feeds.newestReport = r.time;
};
let passingsIn;
const passingsCame = new Promise((r) => { passingsIn = r; });   // (Trafikverket's first passings are in: the passings file waits for them)
const onPassingList = (list, how) => { state.addPassings(list, Date.now(), how); passingsIn(); };
let replayTimetable = null, replayDays = null;   // a replay's first timetable rows and its days, for its tap files (below)
const replayLater = [];       // its later rows, until the timetable is made (then straight to it)
let replayAdd = rows => replayLater.push(...rows);
const stops = replayName
  ? [startReplay(replayName, { onRecords: onPositionRecords, onPassings: onPassingList, onPlanned: rows => state.addPlanned(rows, Date.now()),
      onStatus: s => { onFeed('positions')(s); onFeed('passings')(s); }, onTimetable: (rows, days) => { replayTimetable = rows; replayDays = days; }, onTimetableRows: rows => replayAdd(rows) })]
  : [
    followPositions({ onRecords: onPositionRecords, onStatus: onFeed('positions'), retryStreamMs: MIN }),
    followPassings({ onPassings: onPassingList, onStatus: onFeed('passings'), retryStreamMs: MIN }),
  ];
if (replayName) log(`replaying data/positions-${replayName}.jsonl (times moved to now)${KEY ? '' : '; no key: no stations, disruptions or stats'}`);

// ---------- timers ----------
const timers = new Set();   // pending timeouts (a fired one leaves the set, so it doesn't grow over days)
const later = (ms, fn) => { const id = setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); };
// Run fn now-ish (after `first` ms) and then every `ms`; a failed run is tried again after a minute.
function every(name, ms, first, fn) {
  const run = async () => {
    let wait = ms;
    try { await fn(); } catch (e) { log(`${name}: ${e.message}; again in 1 min`); wait = Math.min(ms, MIN); }
    later(wait, run);
  };
  later(first, run);
}

// The day (build plan part 4, 2026-11-22): with the first live file of each minute a sample of every train
// (fetcher/state.mjs sampleHistory), and when a 15-minute slot has ended its file (history-<slot>.json) and the day's
// overview (src/live-file.js daySumOf: every slot's counts for the last day). A slot this run started in the middle of
// goes out with what it has; a replay (--replay) makes them the same way. All of it in fetcher/history.mjs since
// 2026-12-05, which also keeps the slot being gathered and the overview's counts in --state-dir (below), so a restart
// no longer loses them (v1 review r7-10; a replay keeps nothing: its times are not the clock's).
let endsOf = null;   // a train's trip ends, once the timetable is there (below)
const stateDir = arg('--state-dir');
const dayHistory = createHistory({ state, shelf, log, endsOf: id => endsOf?.(id) ?? null, file: stateDir && !replayName ? `${stateDir}/${KEPT_NAME}` : null });
const historyTick = t => dayHistory.tick(t);

// The live file, at the start of every 5-s slot.
// One round that throws must not stop the live files for good (until 2026-11-24 the next round was set only at the
// end; the hang review, finding 7): the next one is always set, the error logged when it changes.
let liveError = null;
function liveTick() {
  try {
    const t = Date.now();
    try { historyTick(t); } catch (e) { log(`history: ${e.message}`); }
    // Uploading: only what is in the bucket (fetcher/upload.mjs names()); else (--serve) everything on the shelf.
    const names = uploader ? uploader.names() : shelf.names(); delete names.live;
    const live = buildLive(state, t, names);
    live.feeds = { positions: feeds.positions.mode, passings: feeds.passings.mode, lastRecordAt: feeds.lastRecordAt };
    if (LIVE_EVERY !== LIVE_MS) live.every = LIVE_EVERY;   // (pages and apps read at this pace: src/files-source.js everyIn)
    shelf.put('live', t, live);
    shelf.sweep(t);
    liveError = null;
  } catch (e) {
    if (e.message !== liveError) log(`live file: ${e.stack ?? e.message}`);
    liveError = e.message;
  } finally { later(LIVE_EVERY - (Date.now() % LIVE_EVERY) + 50, liveTick); }
}
// (every 5 s; TUNE_LIVE_S may make it 10, 15 or 20: fetcher/tuning.mjs. Each file keeps its 5-s slot's name, on a
// whole number of slots from the minute, so a page reading at that pace finds it)
const LIVE_EVERY = tuning.liveS * 1000;
later(LIVE_EVERY - (Date.now() % LIVE_EVERY) + 50, liveTick);

// Passings: the whole 90 minutes every 10 minutes, and every minute only what came since (fetcher/files.mjs KINDS).
// The first one waits for Trafikverket's first answer: made before it, it was empty, and the 90 minutes that then came
// were in no file for 10 minutes (state.mjs addPassings: first), so pages opened meanwhile knew no lateness (the last
// code review, 2026-12-24, finding 5). A page without the file asks again with each live file.
let passingsBaseAt = null;
every('passings file', 10 * MIN, 15000, async () => { await passingsCame; const t = Date.now(); shelf.put('passings', t, buildPassings(state, t)); passingsBaseAt = t; });
every('passings-add file', tuning.addsS * 1000, 75000, () => {
  const t = Date.now();
  if (passingsBaseAt !== null) shelf.put('passings-add', t, buildPassings(state, t, passingsBaseAt));
});

// Planned routes for the trains on the map: fetcher/ask-routes.mjs.
let plannedBaseAt = null, plannedBaseIds = null;
const askRoutes = () => askRoutesOnce(state, fetchPlannedRoutes);
if (viewers) every('viewers', 10 * MIN, 30000, () => viewers.round());
if (!replayName) every('planned routes', 30000, 10000, askRoutes);   // a replay brings its own
const shownIds = t => state.trains(t).map(r => r.id);
every('planned file', 10 * MIN, 40000, () => {
  const t = Date.now();
  const ids = shownIds(t);
  shelf.put('planned', t, buildPlanned(state, t, ids, t - MAX_BACK_MS));
  plannedBaseAt = t; plannedBaseIds = new Set(ids);
});
every('planned-add file', tuning.addsS * 1000, 100000, () => {
  const t = Date.now();
  if (plannedBaseAt !== null) shelf.put('planned-add', t, buildPlanned(state, t, shownIds(t), t - MAX_BACK_MS, plannedBaseAt, plannedBaseIds));
});

if (KEY) every('disruptions', 5 * MIN, 2000, async () => {
  const t = Date.now();
  shelf.put('disruptions', t, { v: FORMAT, t, kind: 'disruptions', disruptions: await fetchDisruptions(t) });
});
if (KEY) every('stats', 5 * MIN, 4000, async () => {
  const t = Date.now(), day = swedishDay(t);
  const c = await fetchCancelledToday(day);
  // cancelledBy (added 2026-11-21): [[company, trains], ...] (a list, so the format's fields stay the same whatever the companies)
  shelf.put('stats', t, { v: FORMAT, t, kind: 'stats', day, cancelled: c.count, cancelledBy: Object.entries(c.byBrand) });
});
if (KEY) every('stations', 24 * 60 * MIN, 1000, async () => {
  const t = Date.now();
  shelf.put('stations', t, { v: FORMAT, t, kind: 'stations', stations: [...(await fetchStations()).values()] });
});

// Today's arrivals (the stats page's graph): the whole day once, then only what changed every 5 minutes (as
// src/day-stats.js asks); a whole-day file is made from memory every hour, a changes file every 5 minutes.
const arr = { day: null, rows: new Map(), asOf: null, changed: new Map(), fullAt: 0 };
// (its rows: fetcher/files.mjs buildArrivals)
if (KEY) every('arrivals', 5 * MIN, 6000, async () => {
  const t = Date.now(), day = swedishDay(t);
  if (day !== arr.day) Object.assign(arr, { day, rows: new Map(), asOf: null, changed: new Map(), fullAt: 0 });
  const list = await fetchDayArrivals(swedishMidnight(t), arr.asOf === null ? null : arr.asOf - 5 * MIN);
  for (const r of list) { arr.rows.set(r.id, [r.planned, r.actual, r.brand]); arr.changed.set(r.id, [r.planned, r.actual, r.brand]); }
  arr.asOf = t;
  if (t - arr.fullAt >= 60 * MIN) {
    shelf.put('arrivals', t, buildArrivals('arrivals', t, day, arr.rows));
    arr.fullAt = t; arr.changed = new Map();
  } else shelf.put('arrivals-add', t, buildArrivals('arrivals-add', t, day, arr.changed));
});

// ---------- taps from files (plan step 4, 2026-11-17: fetcher/timetable.mjs, src/tap-files.js) ----------
// The tap files (fetcher/tap-round.mjs). The index every 10 minutes, the station messages every 2 minutes. A replay uses
// its recording's timetable (seeded, nothing asked; since 2026-11-19, TODO 37: the format check on this computer then
// sees the tap files of the code about to be released; no station messages).
let tapRound = null;
// --state-dir <folder> (read above, for the day's history): what is written to disk. Here the stops taken out of
// trains' plans (fetcher/deleted.mjs, TODO 77; Max 2026-11-28: "Ja, på disk"), so a restart keeps those older than
// Trafikverket's 25 hours. The Linux service: /var/lib/sparat (StateDirectory). Without it: memory only.
const timetable = replayName
  ? createTimetable({ log, seed: { days: replayDays ?? [], rows: replayTimetable ?? [] } })
  : KEY ? createTimetable({ log, onLoaded: () => tapRound?.loaded(), deleted: createDeleted({ log, file: stateDir ? `${stateDir}/deleted.json` : null }) }) : null;
if (timetable) {
  endsOf = id => timetable.ends(id);
  stops.push(() => timetable.stop());
  if (replayName) { timetable.add(replayLater.splice(0)); replayAdd = rows => timetable.add(rows); }
  tapRound = createTapRound({ timetable, shelf });
  every('tap files', tuning.tapRoundS * 1000, 30000, () => tapRound.tick());
  const notReady = () => { throw new Error('the timetable is still loading'); };   // every() tries again in a minute
  every('taps index', 10 * MIN, 45000, () => { if (!timetable.ready()) notReady(); const t = Date.now(); shelf.put('taps-index', t, { v: FORMAT, ...timetable.index(t) }); });
  every('messages file', 2 * MIN, 50000, () => { const t = Date.now(); shelf.put('messages', t, { v: FORMAT, ...timetable.messages(t) }); });
}

// ---------- the last resort: uploads stuck ----------
// Nothing reached R2 for 10 minutes although Trafikverket answers and nothing says why (fetcher/upload.mjs
// uploadStuck; the hang review, finding 3): stop with code 1, systemd starts the fetcher again 5 s later
// (Restart=always) and the monitor counts the restart. Catches hangs nobody has found yet.
if (uploader && !replayName) every('upload watch', MIN, MIN, () => {
  if (!uploadLib.uploadStuck(uploader.stats(), { now: Date.now(), since: startedAt, lastRecordAt: feeds.lastRecordAt })) return;
  log(`upload: nothing reached R2 for ${uploadLib.STUCK_MS / MIN} minutes while Trafikverket answers: restarting (systemd starts the fetcher again)`);
  stop('uploads stuck', 1);
});

// ---------- a status line every 10 minutes ----------
let lastLoad = { asks: 0, streams: 0, at: Date.now(), cpu: process.cpuUsage() };
every('status', 10 * MIN, 10 * MIN, () => {
  const s = status(), ms = Date.now() - lastLoad.at, cpu = process.cpuUsage(lastLoad.cpu);
  log(`status: ${s.state.trains} trains, ${s.state.passings} passings, ${s.state.planned} routes; Trafikverket ${((load.asks - lastLoad.asks) / (ms / MIN)).toFixed(1)} asks/min, ${load.streams - lastLoad.streams} streams opened; ` +
    `${s.upload ? `uploads ${s.upload.ok} ok, ${s.upload.failed} failed, ${s.upload.reconnects} reconnects, ${s.upload.waiting} waiting; ` : ''}` +
    `memory ${s.memoryMB} MB, CPU ${((cpu.user + cpu.system) / 10 / ms).toFixed(1)} %; feeds ${feeds.positions.mode}/${feeds.passings.mode}` +
    (s.taps ? `; timetable ${s.taps.rows} rows (${s.taps.days.join(', ')}), ${s.taps.changes} changes, last ${s.taps.lastChangeAgo} s ago, ${s.taps.messages} messages` : ''));
  // The data in by kind, these 10 minutes, the three biggest (a line of its own, so a cut status line keeps it; TODO 126)
  const by = Object.entries(load.bytesBy).map(([k, n]) => [k, n - (lastLoad.bytesBy?.[k] ?? 0)]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const mb = n => `${(n / 1e6).toFixed(1)} MB`;
  log(`data in: ${mb(by.reduce((a, [, n]) => a + n, 0))} in 10 min; most: ${by.slice(0, 3).map(([k, n]) => `${k} ${mb(n)}`).join(', ') || 'none'}`);
  lastLoad = { asks: load.asks, streams: load.streams, at: Date.now(), cpu: process.cpuUsage(), bytesBy: { ...load.bytesBy } };
});

// ---------- stopping ----------
async function stop(why, code = 0) {
  const s = status(), mins = (Date.now() - load.since) / MIN;
  log(`stopping (${why}) after ${mins.toFixed(1)} min: ${s.state.trains} trains, ${s.state.passings} passings, ${s.state.planned} routes, ` +
    `${Object.keys(s.files).length} kinds of files; Trafikverket ${(load.asks / mins).toFixed(1)} asks/min, ${load.streams} streams opened; ` +
    `${s.upload ? `uploads ${s.upload.ok} ok, ${s.upload.failed} failed; ` : ''}memory ${s.memoryMB} MB; feeds ${feeds.positions.mode}/${feeds.passings.mode}`);
  setTimeout(() => process.exit(code), 10000).unref();   // stopping itself can't hang (the uploader's close waits 3 s at most)
  for (const s of stops) s();
  for (const t of timers) clearTimeout(t);
  server?.close();
  statusServer?.close();
  await uploader?.close();
  process.exit(code);
}
process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));
if (minutes) setTimeout(() => stop(`${minutes} minutes`), minutes * MIN);

// --test-breaks A,B,...: at these minutes after the start, pretend the internet is lost for a minute (or for L minutes
// with AxL, e.g. 30x5): Trafikverket can't be reached, the open streams break, the upload connection drops and can't
// reconnect (the live tests).
const breaks = arg('--test-breaks');
if (breaks) for (const part of breaks.split(',')) {
  const [m, len = 1] = part.split('x').map(Number);
  setTimeout(() => {
    log(`test break: no internet for ${len * 60} s`);
    offlineUntil = Date.now() + len * MIN;
    for (const es of NodeEventSource.open) es.fail();
    uploader?.breakFor(len * MIN);
  }, m * MIN);
}
log(`started (${envPath}; Node ${process.version}, ${process.platform}, process ${process.pid})`);
log(`rhythms: live file every ${tuning.liveS} s, tap files every ${tuning.tapRoundS} s, passings-add and planned-add every ${tuning.addsS} s, write cap ${tuning.writeCap} a day${tuning.set.length ? ` (set: ${tuning.set.join(', ')})` : ' (the normal ones)'}`);
