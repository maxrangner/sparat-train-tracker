// The files' MEANING stays the same for released pages and apps (HARD RULE, files backwards compatible; 2026-11-19,
// TODO 37, Codex's beta review point 15). tools/format-check.mjs compares types only: two number fields swapped in a
// row, or a field given another meaning, pass it. This check makes files with today's code from made-up input in
// which every field has its own value, reads them with the readers as RELEASED (src/live-file.js and src/tap-files.js
// taken from the version tag with git, into a temp folder) and with today's, and fails when a field the released
// reader knows reads differently. Covers the row kinds: the live file's trains and passings, passings, planned,
// cards, boards, taps-add, history (2026-11-22), and (2026-11-21, TODO 37's rest) arrivals + arrivals-add and the station messages: their
// readers are src/live/arrivals.js (until 0.7 src/main.js filesArrivals, taken out of the tag's main.js by its name and
// run on its own: the page itself can't run here) and src/files-source.js filesTapAsker (the tag's module with what it imports). Kinds with
// named fields (stations, disruptions, stats, taps-index) can't swap by position, and a renamed field fails
// format-check as "gone". Since 2026-12-16 (format-lock prep) also: a station's day file, the day's overview
// (daySumOf), a card asked by internal number (taps-index), and the live file read whole by startFilesSource with the
// stations and planned files it names (what reaches the page). A reader the release had that can't be taken from it
// fails (it was skipped quietly).
// Which releases: the newest version tag; from the first app release on, every tag from tools/file-formats.json
// releasedFrom on (set at that release).
// Offline, a second or two. Run: node tools/format-read-check.mjs     exit code 0: same meaning (or not enforced
// yet: only a warning); 1: a released reader reads something else.
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import * as now from '../src/live-file.js';
import * as tapsNow from '../src/tap-files.js';
import { buildLive, buildPassings, buildPlanned, buildArrivals, buildHistory, buildDaySum } from '../fetcher/files.mjs';
import { historySlot } from '../src/live-file.js';
import { filesTapAsker, startFilesSource as startNow } from '../src/files-source.js';
import { arrivalsReader as arrivalsNow } from '../src/live/arrivals.js';
import { createTimetable } from '../fetcher/timetable.mjs';

const list = JSON.parse(readFileSync('tools/file-formats.json', 'utf8'));
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();
const ver = tag => tag.slice(1).split('.').map(Number);
const newer = (a, b) => { const x = ver(a), y = ver(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
const tags = git('tag', '--list', 'v*').split('\n').filter(t => /^v\d+\.\d+\.\d+$/.test(t)).sort((a, b) => (newer(a, b) ? 1 : -1));
if (!tags.length) { console.log('format-read-check: no version tag: skipped'); process.exit(3); }   // (3: not checked; tools/check.mjs)
const from = list.releasedFrom ?? tags.at(-1);
const released = tags.filter(t => !newer(from, t));

// ---------- made-up input: every field its own value ----------
const T = Date.parse('2026-11-19T12:00:00Z');
const day = '2026-11-19T00:00:00.000+01:00';
const trains = [
  { id: '1234/2026-11-19', number: '5678', lon: 18.12345, lat: 59.54321, speed: 87, bearing: 213, time: T - 4321, gone: false },
  { id: '8765/2026-11-19', number: '', lon: 11.98765, lat: 57.70123, speed: null, bearing: null, time: T - 61000, gone: true },
];
const passings = [
  { key: '1234/2026-11-19', minutes: 3, station: 'Cst', time: T - 20000, brand: 'SJ Regional', activity: 'Avgang' },
  { key: '8765/2026-11-19', minutes: -1, station: 'G', time: T - 9000, brand: 'Västtågen', activity: 'Ankomst' },
];
const planned = [
  { key: '1234/2026-11-19', sig: 'U', activity: 'Ankomst', planned: T + 1800000 },
  { key: '1234/2026-11-19', sig: 'Cst', activity: 'Avgang', planned: T - 600000 },
];
const brands = { '1234/2026-11-19': 'SJ Regional' };
const state = {
  trains: () => trains,
  passings: () => passings,
  plannedRows: () => ({ rows: planned, brands }),
};
const iso = ms => new Date(ms).toISOString();
const ann = (n, extra) => ({
  OperationalTrainNumber: '1234', AdvertisedTrainIdent: '91', ScheduledDepartureDateTime: day, LocationSignature: 'Cst',
  ActivityType: 'Avgang', Advertised: true, Canceled: false, Deleted: false,
  AdvertisedTimeAtLocation: iso(T + n * 600000), EstimatedTimeAtLocation: iso(T + n * 600000 + 120000), TimeAtLocation: undefined,
  TrackAtLocation: '7b', FromLocation: [{ LocationName: 'Cst', Order: 0, Priority: 1 }], ToLocation: [{ LocationName: 'U', Order: 0, Priority: 1 }],
  ProductInformation: [{ Code: 'PNA001', Description: 'SJ Regional' }], Deviation: [{ Code: 'ANA027', Description: 'Spårändrat' }],
  OtherInformation: [{ Code: 'ONA001', Description: 'Ej påstigning' }], Booking: [{ Code: 'BNA001', Description: 'Platsbokning' }],
  Service: [{ Code: 'SNA001', Description: 'Bistro' }], TrainComposition: [{ Code: 'KNA001', Description: 'Vagnsordning 1-6' }],
  ModifiedTime: iso(T - 1000), ...extra,
});
const anns = [ann(1), ann(2, { ActivityType: 'Ankomst', LocationSignature: 'U', TrackAtLocation: '3', Canceled: true }),
  ann(-1, { TimeAtLocation: iso(T - 590000), LocationSignature: 'Sci', AdvertisedTrainIdent: '' })];
// Station messages: one in force, one with no start or end, one not begun (left out by every reader), one elsewhere.
const msgs = [
  { LocationCode: 'Cst', FreeText: 'Hiss ur funktion', StartDateTime: iso(T - 3600000), EndDateTime: iso(T + 3600000), Status: 'Normal' },
  { LocationCode: 'Cst', FreeText: 'Välkommen', StartDateTime: null, EndDateTime: null, Status: 'Lag' },
  { LocationCode: 'Cst', FreeText: 'Spårarbete i natt', StartDateTime: iso(T + 7200000), EndDateTime: iso(T + 9000000), Status: 'Hog' },
  { LocationCode: 'U', FreeText: 'Ny ingång', StartDateTime: iso(T - 60000), EndDateTime: null, Status: 'Normal' },
];
const tt = createTimetable({ log: () => {}, seed: { days: ['2026-11-19'], rows: anns, messages: msgs } });

// ---------- the files, made by today's code ----------
const live = buildLive(state, T, {});
const files = [
  ['live trains', live.trains.map(r => [r, live.t]), 'trainOf'],
  ['live passings', live.passings.map(r => [r]), 'passingOf'],
  ['passings', buildPassings(state, T).passings.map(r => [r]), 'passingOf'],
  ['planned', (f => f.rows.map(r => [r, f.brands]))(buildPlanned(state, T, [], 0)), 'plannedOf'],
  // The day's history (2026-11-22): a train with two points, every field its own value.
  ['history', (f => f.trains.map(r => [r, f.t]))(buildHistory(historySlot(T), [{ id: '1234/2026-11-19', number: '5678', brand: 'SJ Regional', start: 'Mra', end: 'Cst',
    from: T + 60000, until: T + 240000, points: [{ time: T + 37000, lon: 18.12345, lat: 59.54321, speed: 87, bearing: 213, late: 3 },
      { time: T + 101000, lon: 18.13456, lat: 59.55432, speed: null, bearing: null, late: -1 }] }])), 'historyOf'],
];
const tapFiles = [['card', tt.card(tapsNow.groupOf('91'), T)], ['board', tt.board(tapsNow.groupOf('Cst'), T)], ['taps-add', tt.changes(0, T)],
  ['day', tt.day(tapsNow.groupOf('Cst'), T)]];   // (a station's whole day: since 2026-12-16 here)
// The day's overview (2026-12-16): three quarters' counts.
const daySum = buildDaySum(T, new Map([[historySlot(T) - 2, [9, 5, 2, 1, 1]], [historySlot(T) - 1, [7, 4, 0, 2, 1]], [historySlot(T), [0, 0, 0, 0, 0]]]));
// A card asked by the train's internal number (the index gives its public one: taps-index) (2026-12-16).
const tapIndex = { v: now.FORMAT, ...tt.index(T) };
const routeReader = asker => asker(kind => Promise.resolve(kind === 'taps-index' ? tapIndex : kind === `card-${tapsNow.groupOf('91')}` ? tapFiles[0][1] : kind === 'taps-add' ? tapFiles[2][1] : null), () => T)
  ('route', { by: 'op', value: '1234', date: '2026-11-19' }).then(a => a.TrainAnnouncement);
// The live file read whole, as a page does (src/files-source.js startFilesSource: take), with the stations and planned
// files it names: what reaches the page (records, passings, planned rows, stations) (2026-12-16).
const stationsFile = { v: now.FORMAT, t: T, kind: 'stations', stations: [{ sig: 'Cst', name: 'Stockholm C', lon: 18.05, lat: 59.33 }, { sig: 'U', name: 'Uppsala C', lon: 17.64, lat: 59.86 }] };
const liveWhole = { ...live, files: { stations: 'stations-1.json', planned: 'planned-1.json' } };
async function readWhole(start) {
  const got = { records: [], passings: [], planned: [], stations: [] };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const name = String(url).split('/').pop();
    const body = name.startsWith('live-') ? liveWhole : name === 'stations-1.json' ? stationsFile : name === 'planned-1.json' ? buildPlanned(state, T, [], 0) : null;
    return { ok: body !== null, status: body ? 200 : 404, headers: { get: () => null }, json: async () => body };
  };
  try {
    const stop = start('http://site/', { onRecords: r => got.records.push(...r), onStatus() {}, onPassings: p => got.passings.push(...p),
      onPlanned: p => got.planned.push(...p), onStations: m => got.stations.push(...[...m.values()]), onFile() {} });
    for (let i = 0; i < 40 && !(got.records.length && got.planned.length && got.stations.length); i++) await new Promise(r => setTimeout(r, 50));
    stop();
  } finally { globalThis.fetch = realFetch; }
  // (the records' times as the file gave them: the page's clock learnt from the file moves nothing here)
  return got;
}
const wholeNow = await readWhole(startNow);
if (!wholeNow.records.length || !wholeNow.planned.length || !wholeNow.stations.length) { console.log(`format-read-check: the live file read whole gave ${wholeNow.records.length} trains, ${wholeNow.planned.length} planned rows, ${wholeNow.stations.length} stations (the check itself is broken)`); process.exit(1); }
for (const [k, f] of tapFiles) if (!f.r.length) { console.log(`format-read-check: the made-up ${k} file is empty (the check itself is broken)`); process.exit(1); }
// Arrivals: the whole day an hour ago, what changed since (one train again, one new); the messages file.
const DAY = '2026-11-19';
const arrFiles = {
  arrivals: buildArrivals('arrivals', T - 3600000, DAY, new Map([['1234/2026-11-19', [T - 600000, T - 540000, 'SJ Regional']], ['8765/2026-11-19', [T + 900000, null, 'Västtågen']]])),
  'arrivals-add': buildArrivals('arrivals-add', T - 60000, DAY, new Map([['1234/2026-11-19', [T - 600000, T - 480000, 'SJ Regional']], ['4321/2026-11-19', [T - 120000, T - 30000, null]]])),
};
const msgFile = { v: now.FORMAT ?? 1, ...tt.messages(T) };
const sigs = [...new Set(msgs.map(m => m.LocationCode))];
// The arrivals reader, run with the files above (its fileOf, swedishDay, now): src/live/arrivals.js; released before
// it, filesArrivals taken out of that tag's main.js.
const fileOf = async kind => { if (!arrFiles[kind]) throw new Error(`no ${kind} file yet`); return arrFiles[kind]; };
function arrivalsReader(src) {
  const i = src.indexOf('async function filesArrivals(');
  const end = i < 0 ? -1 : src.indexOf('\n}\n', i);
  if (end < 0) return null;
  const fn = new Function('fileOf', 'swedishDay', 'now', `${src.slice(i, end + 2)}\nreturn filesArrivals;`);
  return fn(fileOf, () => DAY, () => T);
}
const arrNow = arrivalsNow(fileOf, () => T);
const msgReader = asker => Promise.all(sigs.map(sig => asker(kind => Promise.resolve(kind === 'messages' ? msgFile : null), () => T)('messages', { sig })))
  .then(answers => answers.flatMap(a => a.TrainStationMessage));
const arrRowsNow = await arrNow(null, null), msgRowsNow = await msgReader(filesTapAsker);
if (arrRowsNow.length !== 4 || msgRowsNow.length !== 3) { console.log(`format-read-check: made-up arrivals or messages read as ${arrRowsNow.length} and ${msgRowsNow.length} rows (4 and 3 expected: the check itself is broken)`); process.exit(1); }

// ---------- read with the released readers and today's ----------
const dir = join(tmpdir(), `sparat-readers-${process.pid}`);
let differ = 0, compared = 0;
const say = (tag, what, i, k, a, b) => { if (differ++ < 12) console.log(`FAIL ${tag} ${what} row ${i}: "${k}" reads ${JSON.stringify(a)} with the released reader, ${JSON.stringify(b)} with today's`); };
const same = (tag, what, i, old, cur) => {
  compared++;
  if (old && typeof old === 'object') { for (const k of Object.keys(old)) if (!isDeepStrictEqual(old[k], cur?.[k])) say(tag, what, i, k, old[k], cur?.[k]); }
  else if (!isDeepStrictEqual(old, cur)) say(tag, what, i, '(row)', old, cur);
};
try {
  for (const tag of released) {
    const at = join(dir, tag);
    mkdirSync(at, { recursive: true });
    writeFileSync(join(at, 'package.json'), '{ "type": "module" }');
    // A module as released, with the modules it imports from beside it (src/files-source.js imports three).
    const show = name => { try { return execFileSync('git', ['show', `${tag}:src/${name}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; } };
    const put = (name, seen = new Set()) => {
      if (seen.has(name)) return true;
      seen.add(name);
      const src = show(name);
      if (src === null) return false;
      writeFileSync(join(at, name), src);
      for (const m of src.matchAll(/^import [^;]*? from '\.\/([\w-]+\.js)';/gm)) if (!put(m[1], seen)) return false;
      return true;
    };
    const take = async name => (put(name) ? import(pathToFileURL(join(at, name)).href) : null);
    const old = await take('live-file.js'), oldTaps = await take('tap-files.js'), oldSource = await take('files-source.js');
    // (src/live/arrivals.js as released, beside the clock.js it imports, one folder up)
    const takeArrivals = async () => {
      const src = show('live/arrivals.js');
      if (src === null || !put('clock.js')) return null;
      mkdirSync(join(at, 'live'), { recursive: true });
      writeFileSync(join(at, 'live', 'arrivals.js'), src);
      return (await import(pathToFileURL(join(at, 'live', 'arrivals.js')).href)).arrivalsReader(fileOf, () => T);
    };
    const oldArr = arrivalsReader(show('main.js') ?? '') ?? await takeArrivals();
    // A reader the release had that can't be taken from it is a failure, not a quiet skip (2026-12-16: until then a
    // reader moved to another file was simply no longer compared).
    const there = (what, x) => { if (!x) { differ++; console.log(`FAIL ${tag}: ${what} can't be taken from the release (moved or renamed? this check must follow it)`); } return Boolean(x); };
    if (there('src/live-file.js', old)) for (const [what, rows, fn] of files) {
      if (!there(`live-file.js ${fn} (${what})`, old[fn])) continue;
      rows.forEach((args, i) => same(tag, what, i, old[fn](...args), now[fn](...args)));
    }
    if (there('src/tap-files.js decodeRows', oldTaps?.decodeRows)) for (const [what, f] of tapFiles) {
      const a = oldTaps.decodeRows(f), b = tapsNow.decodeRows(f);
      if (a.length !== b.length) say(tag, what, '(all)', 'rows', a.length, b.length);
      a.forEach((x, i) => same(tag, what, i, x, b[i]));
    }
    // These readers pick rows (the day, the time a message is in force), so as many rows must come out too.
    const sameList = (what, a, b) => {
      if (a.length !== b.length) say(tag, what, '(all)', 'rows', a.length, b.length);
      a.forEach((x, i) => same(tag, what, i, x, b[i]));
    };
    if (there('the arrivals reader', oldArr)) sameList('arrivals', await oldArr(null, null), arrRowsNow);
    if (there('src/files-source.js filesTapAsker', oldSource?.filesTapAsker)) {
      sameList('messages', await msgReader(oldSource.filesTapAsker), msgRowsNow);
      sameList('a card by internal number (taps-index)', await routeReader(oldSource.filesTapAsker), await routeReader(filesTapAsker));
    }
    if (there('live-file.js daySumOf', old?.daySumOf)) sameList('daysum', [...old.daySumOf(daySum)], [...now.daySumOf(daySum)]);
    if (there('src/files-source.js startFilesSource', oldSource?.startFilesSource)) {
      const a = await readWhole(oldSource.startFilesSource);
      for (const k of ['records', 'passings', 'planned', 'stations']) sameList(`the live file read whole: ${k}`, a[k], wholeNow[k]);
    }
  }
} finally { rmSync(dir, { recursive: true, force: true }); }

console.log(`${differ ? 'format-read-check FAILED' : 'format-read-check ok'}: today's files read by the released readers of ${released.join(', ')}: ${compared} rows compared${differ ? `, ${differ} field(s) read differently` : ', every field reads the same'}`);
if (differ && !list.enforced) { console.log('note: not enforced yet (until the first app release, tools/file-formats.json enforced: false): only a warning'); process.exit(0); }
process.exit(differ ? 1 : 0);
