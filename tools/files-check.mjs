// The public page's file reader (src/files-source.js) and its board answer, against a pretend site in memory: no
// network, a few seconds (the cases' minutes pass on a pretend clock, see fast() below). Each case is a fault Codex's beta review (2026-11-18) found and batch 1 fixed:
//   - a file that answered 404 once is asked for again (point 5: stations were lost until the next day);
//   - a stalled supporting file never holds up the live files (point 5);
//   - home down: far fewer requests than 24 every 5 s (point 6); hidden: none at all (point 6);
//   - a live file in a newer format is not read (TODO 26);
//   - the fetcher's last report time reaches the page (point 7);
//   - a phone clock 30 s, 1 minute or 2 minutes slow reads fresh files soon (point 11, TODO 41); a right or fast clock
//     as before, with at most one extra request a minute;
//   - a station board cuts after dropping trains that are gone (point 2);
//   - the text protector (src/html.js, point 1);
//   - a tap right after its file failed asks again at once (the code review of 2026-11-21, finding 6).
// The review before version 1 (2026-12-03, Codex's points 12 and 13): a train reported gone with the time of its last
// position is passed on (once); a passing whose planned time was corrected replaces the first one on an open page.
// Codex's point 3 (2026-12-05): a board's and a card's time is when the timetable was last known good (the tap files'
// asOf), with the reader alone and with the fetcher's own timetable and tap files against a pretend Trafikverket.
// Run: node tools/files-check.mjs     exit code 0: all hold; 1: one failed
import { startFilesSource, filesTapAsker, DATA_BLOCKED } from '../src/files-source.js';
import { setTapAsker, fetchBoard, fetchStationDay } from '../src/trafikverket.js';
import { esc } from '../src/html.js';
import { FORMAT, LIVE_MS, HISTORY_MS } from '../src/live-file.js';
import { encodeRows, groupOf, groupsIn } from '../src/tap-files.js';
import { swedishDay } from '../src/clock.js';
import { createTimetable } from '../fetcher/timetable.mjs';
import { createTapRound } from '../fetcher/tap-round.mjs';
import { createShelf } from '../fetcher/files.mjs';

const wait = ms => new Promise(r => setTimeout(r, ms));
// A case on a pretend clock (2026-11-21; it took 50 s of real waiting): Date.now and setTimeout, the only clock the
// file reader uses (src/files-source.js), are replaced while the case runs; sleep(ms) moves the pretend time on, timer
// by timer, letting the reader's answers (promises) settle at each step. The pretend site below uses the same clock.
async function fast(run) {
  const realNow = Date.now, realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout;
  let now = realNow(), id = 0;
  const timers = new Map();
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r)); };
  Date.now = () => now;
  globalThis.setTimeout = (cb, ms = 0, ...args) => { timers.set(++id, { at: now + Math.max(0, Number(ms) || 0), cb: () => cb(...args) }); return id; };
  globalThis.clearTimeout = t => { timers.delete(t); };
  const sleep = async (ms) => {
    const end = now + ms;
    for (;;) {
      await settle();
      let next = null;
      for (const [k, t] of timers) if (!next || t.at < next[1].at) next = [k, t];
      if (!next || next[1].at > end) break;
      timers.delete(next[0]);
      now = next[1].at;
      next[1].cb();
    }
    now = end;
    await settle();
  };
  try { await run(sleep); } finally { Date.now = realNow; globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear; }
}
let failed = 0;
const ok = (good, what) => { console.log(`${good ? 'ok  ' : 'FAIL'} ${what}`); if (!good) failed++; };

// A pretend site: live-<slot>.json exists from 0.6 s after its slot began, for a minute, unless liveOk() says no.
// ahead: the site's clock minus this "phone's" (30000: the phone is 30 s slow).
// other(name) -> the file's contents, null for 404, or 'stall' for an answer that never comes (until aborted).
// keep: live files stay (a stopped fetcher deletes nothing); files: an object, or made -> the names that file gives.
// fill: made -> { trains, passings } (the live file's rows, src/live-file.js), for the cases that need some.
function site({ liveOk = () => true, other = () => null, v = FORMAT, lastRecordAt = null, ahead = 0, files = {}, keep = false, fill = () => ({}) } = {}) {
  const asked = [];
  globalThis.fetch = (url, opts = {}) => {
    const name = String(url).split('/').pop();
    asked.push({ name, at: Date.now() });
    // (with the site's Date header, whole seconds, as one.com sends)
    const headers = { get: k => (k.toLowerCase() === 'date' ? new Date(Math.floor((Date.now() + ahead) / 1000) * 1000).toUTCString() : null) };
    const answer = val => Promise.resolve({ ok: val !== null, status: val === null ? 404 : 200, headers, json: async () => val });
    const m = /^live-(\d+)\.json$/.exec(name);
    if (m) {
      const made = Number(m[1]) * 5000 + 50;
      const now = Date.now() + ahead;
      if (!liveOk(made) || made + 600 > now || (!keep && now - made > 60000)) return answer(null);
      return answer({ v, t: made, kind: 'live', trains: [], passings: [], files: { stations: 'stations-1.json', planned: 'planned-1.json', ...(typeof files === 'function' ? files(made) : files) },
        feeds: { positions: 'stream', passings: 'stream', lastRecordAt: lastRecordAt ?? made - 1000 }, ...fill(made) });
    }
    const val = other(name);
    if (val === 'stall') return new Promise((_, rej) => opts.signal?.addEventListener('abort', () => rej(new Error('aborted'))));
    return answer(val ?? null);
  };
  return asked;
}
const handlers = (extra = {}) => ({ onRecords() {}, onStatus() {}, onPassings() {}, onPlanned() {}, onStations() {}, onFile() {}, ...extra });

// 1. stations: 404 first, then there.
{
  let asks = 0, lists = 0;
  site({ other: n => (n === 'stations-1.json' ? (++asks === 1 ? null : { stations: [{ sig: 'Cst', name: 'Stockholm C' }] }) : n === 'planned-1.json' ? { rows: [], brands: {} } : null) });
  const realNow = Date.now;
  let shift = 0; Date.now = () => realNow() + shift;   // the retry wait (30 s) passes at once
  const stop = startFilesSource('http://site/', handlers({ onStations: () => lists++, onFile: () => { shift += 31000; } }));
  for (let i = 0; i < 40 && !lists; i++) await wait(250);
  stop(); Date.now = realNow;
  ok(lists === 1 && asks >= 2, `a stations file that answered 404 once is asked again and delivered (asked ${asks}, delivered ${lists})`);
}
// 2. a stalled planned file: live files go on.
{
  let files = 0;
  site({ other: n => (n.startsWith('planned') ? 'stall' : n === 'stations-1.json' ? { stations: [] } : null) });
  await fast(async (sleep) => {
    const stop = startFilesSource('http://site/', handlers({ onFile: () => files++ }));
    await sleep(11500);
    stop();
  });
  ok(files >= 2, `a stalled supporting file doesn't hold up live files (${files} live files in 11.5 s)`);
}
// 3. home down: requests per minute; 4. hidden: none.
{
  let n = 0, hidden = 0;
  await fast(async (sleep) => {
    const asked = site({ liveOk: () => false });
    const stop = startFilesSource('http://site/', handlers());
    await sleep(30000);
    n = asked.length;
    stop.pause();
    const before = asked.length;
    await sleep(6000);
    hidden = asked.length - before;
    stop();
  });
  // (the far look also tries 5 names ahead since 2026-11-21, for a slow clock; the look for a stopped fetcher's last
  // file 9 history names once, since 2026-12-02)
  ok(n <= 24 + 5 + 3 * 3 + 9, `home down: ${n} requests in 30 s (before the fix: 24 every 5 s, about 150)`);
  ok(hidden === 0, `hidden: ${hidden} requests in 6 s`);
}
// 3c. the fetcher stops, its last live file stays on the site: from 20 s to 2 min after it, few requests (the review
// before version 1, 2026-12-04: each look asked every name back to the last file, up to 24 every 5 s, about 290).
{
  let n = 0;
  await fast(async (sleep) => {
    const stopAt = Date.now() + 30000;
    const asked = site({ liveOk: made => made < stopAt, keep: true });
    const stop = startFilesSource('http://site/', handlers());
    await sleep(30000 + 20000);
    const from = asked.length;
    await sleep(100000);
    n = asked.filter((a, i) => i >= from && a.name.startsWith('live-')).length;
    stop();
  });
  ok(n <= 60, `a stopped fetcher, its last file still there: ${n} live requests from 20 s to 2 min after it (before the fix about 290)`);
}
// 3e. an hour without files (2026-12-08, the review of the move: on Cloudflare every name asked that isn't there is a
// billed read; an hour of a stopped fetcher made each open page ask ~1,140): a page that had files, and one opened
// during it with nothing on the site; then the fetcher is back, and found within the longest wait.
{
  let had = 0, opened = 0, backIn = null, lateLooks = 0;
  await fast(async (sleep) => {
    const stopAt = Date.now() + 30000, backAt = stopAt + 3600000;
    const asked = site({ liveOk: made => made < stopAt || made >= backAt });
    let found = 0;
    const stop = startFilesSource('http://site/', handlers({ onFile: (t) => { if (t >= backAt && backIn === null) backIn = Date.now() - backAt; found++; } }));
    await sleep(30000);
    const from = asked.length;
    await sleep(3600000);
    had = asked.length - from;
    lateLooks = asked.filter((a, i) => i >= from && a.at - stopAt > 1800000).length;
    await sleep(200000);
    stop();
  });
  await fast(async (sleep) => {
    const asked = site({ liveOk: () => false });
    const stop = startFilesSource('http://site/', handlers());
    await sleep(3600000);
    opened = asked.length;
    stop();
  });
  ok(had <= 70 && lateLooks <= 32, `an hour without files, a page that had them: ${had} requests (${lateLooks} in the second half hour; before about 1,140)`);
  ok(opened <= 200, `an hour without files, a page opened then: ${opened} requests (the far look and the last file's search every 20 minutes)`);
  ok(backIn !== null && backIn <= 140000, `the fetcher back after the hour: its file read ${backIn === null ? 'never' : `${Math.round(backIn / 1000)} s`} after (at most 140)`);
}
// 3g. a page opened 8 s before the fetcher's first file: found with the next look (the check before main, 2026-12-08:
// the far look's names ahead counted as asked, and nothing was asked for 2.5 minutes).
{
  let firstAt = null;
  await fast(async (sleep) => {
    const from = Date.now() + 8000;
    site({ liveOk: made => made >= from });
    const start = Date.now();
    const stop = startFilesSource('http://site/', handlers({ onFile: () => { if (firstAt === null) firstAt = Date.now() - start; } }));
    await sleep(60000);
    stop();
  });
  ok(firstAt !== null && firstAt <= 35000, `a page opened 8 s before the first file: it read one after ${firstAt === null ? 'never' : `${Math.round(firstAt / 1000)} s`} (at most 35: the looks 10 then 20 s apart, ±15 %; before the fix 150)`);
}
// 13. room to change things later without a new app (format-lock prep, 2026-12-16): the live file's `groups` (a board
// asks its station's group out of that many), its `every` (the page reads at that pace), and Cloudflare's 429 (the page
// stops asking for a while, not every 5 s).
{
  let asked = null;
  setTapAsker(filesTapAsker(async (kind) => { asked = kind; return null; }, () => Date.now(), () => 64));
  await fetchBoard('Mc', 'Avgang', Date.now(), 4).catch(() => {});
  ok(asked === `board-${groupOf('Mc', 64)}` && groupOf('Mc', 64) !== groupOf('Mc'), `64 groups: the board asks ${asked} (32 groups: board-${groupOf('Mc')})`);
  let reads = 0, liveAsks = 0;
  await fast(async (sleep) => {
    const a = site({ fill: () => ({ every: 15000 }) });
    const stop = startFilesSource('http://site/', handlers({ onFile: () => reads++ }));
    await sleep(5 * 60000);
    liveAsks = a.filter(x => x.name.startsWith('live-')).length;
    stop();
  });
  ok(reads >= 17 && liveAsks <= 24, `every 15 s: in 5 minutes ${reads} files read with ${liveAsks} live requests (every 5 s: 60)`);
  let tooMany = 0, wrongEvery = 0;
  await fast(async (sleep) => {
    const a = site({ fill: () => ({ every: 60000 }) });
    const stop = startFilesSource('http://site/', handlers());
    await sleep(60000);
    wrongEvery = a.filter(x => x.name.startsWith('live-')).length;
    stop();
  });
  await fast(async (sleep) => {
    const headers = { get: () => null };
    globalThis.fetch = (url) => { tooMany++; return Promise.resolve({ ok: false, status: 429, headers, json: async () => null }); };
    const stop = startFilesSource('http://site/', handlers());
    await sleep(3 * 60000);
    stop();
  });
  ok(wrongEvery >= 10, `every 60 s (more than a reader can take: passings would be lost): ignored, read every 5 s (${wrongEvery} asks in a minute)`);
  ok(tooMany <= 8, `answered 429 for 3 minutes: ${tooMany} requests (the wait doubles from 30 s)`);
  ok(groupsIn({ groups: 100 }) === 100 && groupsIn({ groups: 128 }) === null,
    `groups: 100 taken, 128 not (board-105 would be refused by Cloudflare's two-digit names; the code review of 2026-12-17, finding 7)`);
}
// 13b. a slower pace (`every` 20 s): the site makes only every 4th name (from the whole minute, fetcher/main.mjs
// liveTick). The code review of 2026-12-17: a read that missed its file (a slow upload, a phone clock 2.5 s ahead)
// asked the names one and two slots back, never made, and waited a whole period more (40 s: "paused"; finding 1); a
// stopped fetcher's last file was searched 11 names apart and not found (finding 2); Connection said "every 5 s"
// (finding 6).
{
  const on4 = made => Math.floor(made / LIVE_MS) % 4 === 0;
  let reads = 0, paused = 0, every = null;
  await fast(async (sleep) => {
    site({ liveOk: on4, ahead: -2500, fill: () => ({ every: 20000 }) });
    const stop = startFilesSource('http://site/', handlers({ onFile: () => reads++, onStatus: (st) => { if (st.mode === 'paused') paused++; } }));
    await sleep(5 * 60000);
    every = stop.every?.() ?? null;
    stop();
  });
  ok(reads >= 14 && paused === 0 && every === 20000,
    `every 20 s, the phone 2.5 s ahead: ${reads} files in 5 minutes (want 14 or more), "paused" ${paused} times, the pace said ${every} ms`);
  let took = null, want = 0;
  await fast(async (sleep) => {
    // (the fetcher's last file on a name that is not a whole minute's: the whole minute's is 8 names, 40 s, before it)
    const stopAt = Date.now() - 3 * 3600000;
    let last = Math.floor(stopAt / LIVE_MS); last -= ((last % 12) + 12) % 12; last += 8;
    const hs = Math.floor(last * LIVE_MS / HISTORY_MS) - 1;
    want = last * LIVE_MS + 50;
    globalThis.fetch = (url) => {
      const name = String(url).split('/').pop();
      const answer = val => Promise.resolve({ ok: val !== null, status: val === null ? 404 : 200, headers: { get: () => null }, json: async () => val });
      let m = /^live-(\d+)\.json$/.exec(name);
      if (m) {
        const n = Number(m[1]);
        return answer(n > last || n < last - 11 || n % 4 ? null : { v: FORMAT, t: n * LIVE_MS + 50, kind: 'live', every: 20000, trains: [], passings: [], files: {},
          feeds: { positions: 'stream', passings: 'stream', lastRecordAt: n * LIVE_MS } });
      }
      m = /^history-(\d+)\.json$/.exec(name);
      if (m) { const n = Number(m[1]); return answer(n <= hs && n > hs - 40 ? { v: FORMAT, t: n * HISTORY_MS, trains: [] } : null); }
      return answer(null);
    };
    const stop = startFilesSource('http://site/', handlers({ onFile: (t, r, frozen) => { took = { t, frozen }; } }));
    await sleep(3000);
    stop();
  });
  ok(took?.t === want && took.frozen === true,
    `a stopped fetcher at 20 s, 3 h later: its last live file taken (${took ? (took.t === want ? 'the last' : `not the last (${(want - took.t) / 1000} s before)`) : 'none'})`);
}
// 13c. no answer at all after the site had answered (Cloudflare's 429 and blocks carry no CORS headers, so a page sees
// a network error; the code review of 2026-12-17, finding 3): after three in a row nothing is asked for a while (30 s,
// doubling to 2 minutes), the other files' reads too (a file not asked for before: no request; until the fix one); back:
// found within the longest wait. (The live file's looks alone slowed down before too: 15 requests in these 10
// minutes then, 12 now; not what this case tells apart.)
{
  let heldAsks = null, backAt = null, down = false, downAt = 0;
  await fast(async (sleep) => {
    const a = site({ files: { messages: 'messages-1.json' } });
    const realFetch = globalThis.fetch;
    globalThis.fetch = (url, o) => (down ? (a.push({ name: String(url).split('/').pop(), at: Date.now() }), Promise.reject(new TypeError('Failed to fetch'))) : realFetch(url, o));
    const stop = startFilesSource('http://site/', handlers({ onFile: () => { if (downAt && !down && backAt === null) backAt = Date.now() - downAt; } }));
    await sleep(30000);
    down = true;
    await sleep(16000);   // (three looks at the 5-s pace: three network errors)
    const before = a.filter(x => x.name === 'messages-1.json').length;
    await stop.latest('messages');
    await sleep(100);
    heldAsks = a.filter(x => x.name === 'messages-1.json').length - before;
    await sleep(10 * 60000);
    down = false; downAt = Date.now();
    await sleep(3 * 60000);
    stop();
  });
  ok(heldAsks === 0, `three network errors in a row after files had come: another file asked for then is not requested (${heldAsks} requests)`);
  ok(backAt !== null && backAt <= 140000, `back after 10 minutes: a file read after ${backAt === null ? 'never' : `${Math.round(backAt / 1000)} s`} (at most 140: the longest wait, 2 minutes ±15 %)`);
}
// 13d. several files asked at the same moment (the last code review, 2026-12-24, findings 1, 2, 7 and 8): a burst of 429s
// waits once, one blip is one error, a tap's good answer starts the live looks again, and a history file not asked for
// because of a hold is an error (asked again), not a missing file.
{
  const kinds = { a: 'a-1.json', b: 'b-1.json', c: 'c-1.json', d: 'd-1.json', e: 'e-1.json', f: 'f-1.json' };
  // mode: 'ok' | 'net' (no answer) | '429'
  const run = async (body) => {
    await fast(async (sleep) => {
      const a = site({ files: kinds, other: n => (/^[a-f]-1/.test(n) ? { v: FORMAT } : null) });
      const good = globalThis.fetch, st = { mode: 'ok', reads: [] };
      globalThis.fetch = (url, o) => {
        if (st.mode === 'ok') return good(url, o);
        a.push({ name: String(url).split('/').pop(), at: Date.now() });
        return st.mode === 'net' ? Promise.reject(new TypeError('Failed to fetch')) : Promise.resolve({ ok: false, status: 429, headers: { get: () => null }, json: async () => null });
      };
      const stop = startFilesSource('http://site/', handlers({ onFile: () => st.reads.push(Date.now()) }));
      await sleep(21000);
      await body(stop, sleep, st, a);
      stop();
    });
  };
  // (until a live look has just gone out, and failed)
  const aLook = async (a, sleep) => { const n = () => a.filter(x => x.name.startsWith('live-')).length, had = n(); for (let i = 0; i < 600 && n() === had; i++) await sleep(500); };
  const next = (st, from) => { const r = st.reads.find(t => t > from); return r ? Math.round((r - from) / 1000) : null; };
  let burst = null, blip = null, tapped = null, hist = null, later = null;
  await run(async (stop, sleep, st) => {
    st.mode = '429';
    const at = Date.now();
    await Promise.all(Object.keys(kinds).map(k => stop.latest(k).catch(() => null)));
    st.mode = 'ok';
    await sleep(11 * 60000);
    // (the longest time without a live file: the look already set when the burst came still goes out)
    const t = [at, ...st.reads.filter(x => x > at)];
    burst = Math.round(Math.max(...t.slice(1).map((x, i) => x - t[i])) / 1000);
  });
  ok(burst !== null && burst <= 45, `six files answered 429 at once: at most ${burst} s without a live file (want at most 45: one wait of 30 s)`);
  await run(async (stop, sleep, st, a) => {
    st.mode = 'net';
    await Promise.all(['a', 'b', 'c'].map(k => stop.latest(k).catch(() => null)));
    await aLook(a, sleep);
    const at = Date.now();
    st.mode = 'ok';
    await sleep(3 * 60000);
    blip = next(st, at);
  });
  ok(blip !== null && blip <= 6, `one blip with three files on their way and one live look: the next live file after ${blip} s (at most 6: no hold)`);
  await run(async (stop, sleep, st, a) => {
    st.mode = 'net';
    await sleep(16000);   // (three looks: a hold)
    hist = (await stop.history(Date.now() - 2 * HISTORY_MS, Date.now() - 2 * HISTORY_MS)).slots[0];
    await sleep(4 * 60000);
    await aLook(a, sleep);
    st.mode = 'ok';
    const at = Date.now();
    await stop.latestNow('a');
    await sleep(3 * 60000);
    tapped = next(st, at);
    later = (await stop.history(Date.now() - 2 * HISTORY_MS, Date.now() - 2 * HISTORY_MS)).slots[0];
  });
  ok(tapped !== null && tapped <= 6, `the network back after 4 minutes and a tap's file read: the next live file after ${tapped} s (at most 6)`);
  ok(hist && hist.rows === null && Boolean(hist.error), `a history file while the network is down: an error, asked again (${hist?.error ?? 'said to be missing'})`);
  ok(later && later.rows === null && !later.error, 'a history file the site does not have: missing, no error');
}
// 13e. a page opened 55 s after the newest passings-add file (the last code review, 2026-12-24, finding 6): the passing
// received 40 s before it opened is in neither that file nor the live file (30 s), only in the next -add file.
{
  const took = new Set();
  let reads = 0;
  await fast(async (sleep) => {
    const open = Date.now(), row = (k, at) => [k, 3, 'Cst', at, 'SJ', 'Avgang'], lostAt = open - 40000;
    // (-add files made at open - 55 s, + 5 s, + 65 s ...)
    const addAt = made => open - 55000 + Math.floor((made - (open - 55000)) / 60000) * 60000;
    const a = site({ files: made => ({ passings: 'passings-1.json', 'passings-add': `passings-add-${addAt(made)}.json` }),
      fill: made => ({ passings: lostAt > made - 30000 ? [row('lost', lostAt)] : [] }),
      other: (n) => {
        if (n === 'passings-1.json') return { v: FORMAT, t: open - 5 * 60000, passings: [row('base', open - 6 * 60000)] };
        const m = /^passings-add-(\d+)\.json$/.exec(n);
        return m ? { v: FORMAT, t: Number(m[1]), passings: Number(m[1]) >= lostAt ? [row('lost', lostAt)] : [] } : null;
      } });
    const stop = startFilesSource('http://site/', handlers({ onPassings: l => l.forEach(p => took.add(p.key)) }));
    await sleep(5000);
    const early = took.has('base') && !took.has('lost');
    await sleep(5 * 60000);
    reads = a.filter(x => x.name.startsWith('passings')).length;
    stop();
    ok(early && took.has('lost'), `a passing between the -add file and the live file's 30 s: ${took.has('lost') ? 'read from the next -add file' : 'never read'} (the older ones at once: ${early})`);
  });
  ok(reads === 3, `... with ${reads} passings files asked for in 5 minutes (want 3: the whole one and two -add files)`);
}
// 14. bad rows among good ones (format-lock prep, 2026-12-16): each left out, the rest read. A live file with a row
// that isn't a list, one without a place and a passing with an activity no reader knows; a planned file with such a
// row and no brands; a board with a broken row, a row with an unknown activity and a word list entry that isn't JSON.
{
  let trains = [], passings = [], planned = [];
  const good = () => ({ trains: [['1/2026-12-16', '1', 18, 59, 80, 90, 1000, 0], 'junk', ['2/2026-12-16', '2', null, 59, 0, 0, 0, 0], null],
    passings: [['k1', 2, 'Cst', 1765886400000, 'SJ', 'Avgang'], ['k2', 0, 'Cst', 1765886400000, 'SJ', 'Passage'], 7] });
  site({ fill: good, other: n => (n === 'planned-1.json' ? { v: FORMAT, rows: [['k1', 'Cst', 'D', 5], ['k1', 'U', 'X', 6], 'junk'], brands: null } : n === 'stations-1.json' ? { v: FORMAT, stations: [{ sig: 'Cst' }, null, 4] } : null) });
  await fast(async (sleep) => {
    const stop = startFilesSource('http://site/', handlers({ onRecords: r => { trains = trains.concat(r); }, onPassings: p => { passings = passings.concat(p); }, onPlanned: p => { planned = planned.concat(p); } }));
    await sleep(6000);
    stop();
  });
  const ids = new Set(trains.map(r => r.id));
  ok(ids.size === 1 && ids.has('1/2026-12-16') && passings.length === 1 && passings[0].key === 'k1',
    `a live file with bad rows: the good train and passing read (${[...ids].join(', ')}; passings ${passings.map(p => p.key).join(', ')})`);
  ok(planned.length === 1 && planned[0].activity === 'Avgang' && planned[0].brand === null, `a planned file with bad rows: the good one read (${planned.length})`);
  const now = Date.parse('2026-12-16T12:00:00Z');
  const rows = [0, 1, 2].map(i => ({ OperationalTrainNumber: String(500 + i), AdvertisedTrainIdent: String(500 + i), ScheduledDepartureDateTime: '2026-12-16T00:00:00.000+01:00',
    LocationSignature: 'Mc', ActivityType: 'Avgang', Advertised: true, Canceled: false, Deleted: false, AdvertisedTimeAtLocation: new Date(now + (i + 1) * 600000).toISOString() }));
  const file = encodeRows(rows, { v: FORMAT, t: now });
  file.r.push('junk', [...file.r[0].slice(0, 4), 'X', ...file.r[0].slice(5)]);   // not a list; an activity no reader knows
  const broken = [...file.r[1]]; broken[10] = file.d.push('{not json') - 1; file.r[1] = broken;   // a word that isn't JSON
  setTapAsker(filesTapAsker(async kind => (kind === `board-${groupOf('Mc')}` ? file : null), () => now));
  const board = await fetchBoard('Mc', 'Avgang', now, 12).catch(e => e);
  ok(Array.isArray(board) && board.length === 2, `a board with a broken row, a row with activity X and a broken word: the 2 good trains (${Array.isArray(board) ? board.length : board.message})`);
}
// 3f. a right clock asks no name that can't be there yet (the review of the move: once a minute, a billed 404): in 15
// minutes, the live requests against the files read; and the data's address blocked (an ad blocker): said so.
{
  let reads = 0, liveAsks = 0, blockedErr = null, offlineErr = null;
  await fast(async (sleep) => {
    const asked = site();
    const stop = startFilesSource('http://site/', handlers({ onFile: () => reads++ }));
    await sleep(15 * 60000);
    liveAsks = asked.filter(a => a.name.startsWith('live-')).length;
    stop();
  });
  for (const online of [true, false]) {
    await fast(async (sleep) => {
      const realNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
      Object.defineProperty(globalThis, 'navigator', { value: { onLine: online }, configurable: true });
      globalThis.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
      let err = null;
      const stop = startFilesSource('http://site/', handlers({ onStatus: (s) => { if (s.error) err = s.error; } }));
      await sleep(40000);
      stop();
      if (realNav) Object.defineProperty(globalThis, 'navigator', realNav); else delete globalThis.navigator;
      if (online) blockedErr = err; else offlineErr = err;
    });
  }
  ok(liveAsks <= reads + 2, `a right clock, 15 minutes: ${liveAsks} live requests for ${reads} files read (before: one more a minute, a 404)`);
  ok(blockedErr === DATA_BLOCKED && offlineErr !== DATA_BLOCKED, `the data's address gives no answer while online: "${blockedErr}"; offline: "${offlineErr}"`);
}
// 3d. a restarted fetcher's first live files name only what it has sent itself: the page keeps the other names (the
// review before version 1: cards, boards and the number search were gone for a minute or two).
{
  let name = null;
  await fast(async (sleep) => {
    const restartAt = Date.now() + 20000;
    site({ files: made => (made < restartAt ? { 'card-00': 'card-00-1.json' } : {}), other: n => (n === 'card-00-1.json' ? { rows: [] } : n === 'stations-1.json' ? { stations: [] } : null) });
    const stop = startFilesSource('http://site/', handlers());
    await sleep(40000);
    const asked = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (url, o) => { asked.push(String(url).split('/').pop()); return realFetch(url, o); };
    await stop.latestNow?.('card-00').catch(() => null);
    name = asked.find(x => x.startsWith('card-00')) ?? null;
    globalThis.fetch = realFetch;
    stop();
  });
  ok(name === 'card-00-1.json', `after a fetcher restart the page still knows the card file's name (${name ?? 'none'})`);
}
// 3b. a stopped fetcher (2026-12-02, the soft launch): its last minute of live files and the day's history files up to
// it are still on the site; a page opened 3 hours later takes its last live file at once, frozen ("paused" since that
// file's time), in few requests (the first look found nothing and said "something went wrong" over an empty map).
{
  let took = null, mode = null, since = null, n = 0, want = 0;
  await fast(async (sleep) => {
    const stopAt = Date.now() - 3 * 3600000, last = Math.floor(stopAt / LIVE_MS), hs = Math.floor(stopAt / HISTORY_MS) - 1;
    want = last * LIVE_MS + 50;
    const asked = [];
    globalThis.fetch = (url) => {
      const name = String(url).split('/').pop();
      asked.push(name);
      const answer = val => Promise.resolve({ ok: val !== null, status: val === null ? 404 : 200, headers: { get: () => null }, json: async () => val });
      let m = /^live-(\d+)\.json$/.exec(name);
      if (m) {
        const s = Number(m[1]);
        return answer(s > last || s < last - 11 ? null : { v: FORMAT, t: s * LIVE_MS + 50, kind: 'live', trains: [], passings: [], files: {},
          feeds: { positions: 'stream', passings: 'stream', lastRecordAt: s * LIVE_MS } });
      }
      m = /^history-(\d+)\.json$/.exec(name);
      if (m) { const s = Number(m[1]); return answer(s <= hs && s > hs - 40 ? { v: FORMAT, t: s * HISTORY_MS, trains: [] } : null); }
      return answer(null);
    };
    const stop = startFilesSource('http://site/', handlers({ onFile: (t, r, frozen) => { took = { t, frozen }; },
      onStatus: (s) => { mode = s.mode; since = s.since ?? since; } }));
    await sleep(3000);
    n = asked.length;
    stop();
  });
  ok(took?.t === want && took.frozen === true && mode === 'paused' && since === want,
    `a stopped fetcher, 3 h later: its last live file taken frozen (${took ? `${took.t === want ? 'the last' : `not the last (${(want - took.t) / 1000} s before)`}, frozen ${took.frozen}` : 'none'}), "${mode}" since its time (${since === want})`);
  ok(n <= 24 + 5 + 36, `a stopped fetcher: ${n} requests to find it (want at most 65: the first look's 29, the search's 36)`);
}
// 5. a newer format: not read.
{
  let records = 0, mode = null;
  site({ v: FORMAT + 1 });
  await fast(async (sleep) => {
    const stop = startFilesSource('http://site/', handlers({ onRecords: () => records++, onFile: () => records++, onStatus: s => { mode = s.mode; } }));
    await sleep(1500);
    stop();
  });
  ok(mode === 'outdated' && records === 0, `a live file in format ${FORMAT + 1} is not read (status ${mode})`);
}
// 5b. a newer format in another kind (every kind since 2026-12-16): the page says "update" and keeps saying it while
// the live files (still the old format) go on being read.
{
  let files = 0, mode = null, stations = 0;
  const a = site({ other: n => (n === 'stations-1.json' ? { v: FORMAT + 1, stations: [] } : n === 'planned-1.json' ? { v: FORMAT, rows: [], brands: {} } : null) });
  await fast(async (sleep) => {
    const stop = startFilesSource('http://site/', handlers({ onFile: () => files++, onStations: () => stations++, onStatus: s => { mode = s.mode; } }));
    await sleep(70000);
    stop();
  });
  const asks = a.filter(x => x.name === 'stations-1.json').length;
  ok(mode === 'outdated' && files >= 2 && stations === 0,
    `a stations file in format ${FORMAT + 1}: not read, "update" kept (status ${mode}, ${files} live files read, stations taken ${stations})`);
  ok(asks >= 2, `... and asked again after the wait (${asks} asks in 70 s; until the code review of 2026-12-17, finding 5, kept refused: 1)`);
}
// 6. the fetcher's last report time reaches onFile.
{
  let got = null;
  let t0 = null;
  await fast(async (sleep) => {
    t0 = Date.now() - 90000;
    site({ lastRecordAt: t0 });
    const stop = startFilesSource('http://site/', handlers({ onFile: (t, rec) => { got = rec; } }));
    await sleep(1500);
    stop();
  });
  ok(got === t0, 'the fetcher\'s last report time is passed on with each file');
}
// 6b. a phone clock off (point 11, TODO 41): before 2026-11-21 a clock 30 s slow found a 30-s-old file every time
// and never learnt better; 2 minutes slow found nothing. Three minutes on the pretend clock; "fresh": read within 5 s
// of being made (the newest file); the live requests in the third minute against the 12 a minute of the reads.
// A clock far off (TODO 62, 2026-11-22: more than about two minutes off never found a file): set from the site's Date header.
for (const [ahead, what] of [[0, 'right'], [-10000, '10 s fast'], [30000, '30 s slow'], [60000, '1 minute slow'], [120000, '2 minutes slow'],
  [-300000, '5 minutes fast'], [3600000, '1 hour slow'], [-3600000, '1 hour fast']]) {
  const reads = [];   // { at: phone's clock since start, age: by the site's clock }
  let asked, start;
  await fast(async (sleep) => {
    asked = site({ ahead });
    start = Date.now();
    const stop = startFilesSource('http://site/', handlers({ onFile: (t) => reads.push({ at: Date.now() - start, age: Date.now() + ahead - t }) }));
    await sleep(180000);
    stop();
  });
  const lastStale = reads.filter(r => r.age > 5000).map(r => r.at).pop();
  const freshFrom = lastStale === undefined ? 0 : (reads.find(r => r.at > lastStale)?.at ?? Infinity);
  const third = asked.filter(a => a.at - start >= 120000 && /^live-/.test(a.name)).length;
  const fresh = reads.filter(r => r.at >= 120000).length;
  const limit = Math.abs(ahead) > 150000 ? 30000 : ahead > 0 ? 20000 : 10000;   // (the first file can be 5-6.5 s old, by when the page opens in a slot)
  ok(freshFrom <= limit && third <= fresh + 1 && fresh >= 11,
    `a clock ${what}: fresh files from ${(freshFrom / 1000).toFixed(0)} s on (limit ${limit / 1000} s); third minute: ${fresh} files read with ${third} live requests`);
}
// 7. a busy station's board, made the way the fetcher makes it (src/tap-files.js encodeRows): 120 departures every
// 1.5 minutes from 80 minutes ago, those before now gone (left), the rest to come; boards of 4, 12 and 40 rows.
{
  const now = Date.parse('2026-11-18T13:00:00Z');
  const iso = ms => new Date(ms).toISOString();
  const rows = [];
  for (let i = 0; i < 120; i++) {
    const planned = now - 80 * 60000 + i * 90000;
    rows.push({ OperationalTrainNumber: String(1000 + i), AdvertisedTrainIdent: String(1000 + i), ScheduledDepartureDateTime: '2026-11-18T00:00:00.000+01:00',
      LocationSignature: 'Mc', ActivityType: 'Avgang', Advertised: true, Canceled: false, Deleted: false,
      AdvertisedTimeAtLocation: iso(planned), ...(planned < now ? { TimeAtLocation: iso(planned + 30000) } : {}) });
  }
  const toCome = rows.filter(a => !a.TimeAtLocation).length;
  const file = encodeRows(rows, { v: 1, t: now, kind: `board-${groupOf('Mc')}` });
  setTapAsker(filesTapAsker(async kind => (kind === `board-${groupOf('Mc')}` ? file : null), () => now));
  const got = [];
  for (const n of [4, 12, 40]) got.push((await fetchBoard('Mc', 'Avgang', now, n)).length);
  ok(got.join() === '4,12,40', `a board file with ${120 - toCome} trains gone and ${toCome} to come gives 4 / 12 / 40 rows (${got.join(' / ')})`);
  // The search on a board (2026-11-21): the station's day file gives the whole day, the gone ones marked; from a server
  // without day files, the board file (partial).
  const dayFile = encodeRows(rows, { v: 1, t: now, kind: `day-${groupOf('Mc')}` });
  setTapAsker(filesTapAsker(async kind => (kind === `day-${groupOf('Mc')}` ? dayFile : kind === `board-${groupOf('Mc')}` ? file : null), () => now));
  const day = await fetchStationDay('Mc', 'Avgang', now);
  const left = rows.filter(a => a.TimeAtLocation && Date.parse(a.TimeAtLocation) < now).length;   // (gone: left before now)
  ok(day.length === 120 && day.filter(r => r.gone).length === left && !day.partial, `a day file gives the whole day: ${day.length} trains, ${day.filter(r => r.gone).length} gone, not partial`);
  setTapAsker(filesTapAsker(async kind => (kind === `board-${groupOf('Mc')}` ? file : null), () => now));
  const old = await fetchStationDay('Mc', 'Avgang', now);
  ok(old.partial && old.length > 0, `no day file (an older server): the board file's trains, marked partial (${old.length})`);
}
// 7b. over midnight (v1 review r5-3, on the public page): My trains asks a station's day with the next day's first
// hours (fetchStationDay's over). The day file holds only the day's rows; the station's board file holds its next
// trains whatever their day. At 23:10: the 23:41 from Lund arrives in Malmö 00:19, and a 00:05 leaves Malmö. Asked
// with over, both are in the answer (from the board file); asked without (the board's search), the day only, as before.
{
  const now = Date.parse('2026-11-18T22:10:00Z'), iso = ms => new Date(ms).toISOString();   // 23:10 Swedish time
  const row = (num, act, planned, extra = {}) => ({ OperationalTrainNumber: num, AdvertisedTrainIdent: num, ScheduledDepartureDateTime: '2026-11-18T00:00:00.000+01:00',
    LocationSignature: 'Mc', ActivityType: act, Advertised: true, Canceled: false, Deleted: false, AdvertisedTimeAtLocation: iso(planned), ...extra });
  const h = 3600000, m = 60000;
  const today = [row('1001', 'Ankomst', now - 2 * h, { TimeAtLocation: iso(now - 2 * h) }), row('1011', 'Ankomst', now + 20 * m),
    row('2001', 'Avgang', now - 2 * h, { TimeAtLocation: iso(now - 2 * h) }), row('2011', 'Avgang', now + 30 * m)];
  const night = [row('1023', 'Ankomst', now + 69 * m), row('2005', 'Avgang', now + 55 * m, { ScheduledDepartureDateTime: '2026-11-19T00:00:00.000+01:00' }),
    row('2099', 'Avgang', now + 6 * h, { ScheduledDepartureDateTime: '2026-11-19T00:00:00.000+01:00' })];   // (05:10: past the first hours)
  const g = groupOf('Mc');
  const files = { [`day-${g}`]: encodeRows(today, { v: 1, t: now - 5 * m, kind: `day-${g}` }),
    [`board-${g}`]: encodeRows([...today.filter(a => !a.TimeAtLocation), ...night], { v: 1, t: now - 3 * m, kind: `board-${g}` }) };
  setTapAsker(filesTapAsker(async kind => files[kind] ?? null, () => now));
  const nums = async (act, opts) => (await fetchStationDay('Mc', act, now, opts)).map(r => r.number).join(' ');
  const arrOver = await nums('Ankomst', { over: true }), depOver = await nums('Avgang', { over: true });
  ok(arrOver === '1001 1011 1023' && depOver === '2001 2011 2005', `23:10, a station's day with the night after: the 00:19 arrival and the 00:05 departure are there (arrivals ${arrOver}; departures ${depOver})`);
  const arrDay = await nums('Ankomst'), depDay = await nums('Avgang');
  ok(arrDay === '1001 1011' && depDay === '2001 2011', `... and asked without the night (a board's search): the day only (arrivals ${arrDay}; departures ${depDay})`);
}
// 9. a tap right after its file failed (the code review of 2026-11-21, finding 6): asked again at once, not after the
// background files' wait (30 s, doubling up to 5 minutes).
{
  let boardAsks = 0, up = false;
  site({ other: n => (n === 'board-1.json' ? (boardAsks++, up ? { t: 1, b: 0, d: [], r: [] } : null) : n === 'stations-1.json' ? { stations: [] } : n === 'planned-1.json' ? { rows: [], brands: {} } : null),
    files: { board: 'board-1.json' } });
  let got = null;
  await fast(async (sleep) => {
    const stop = startFilesSource('http://site/', handlers());
    await sleep(6000);
    const a = await stop.latestNow('board');           // a 404 (out of reach)
    for (let i = 0; i < 3; i++) await stop.latestNow('board');   // tapped again three times while still out of reach
    up = true;
    await sleep(2000);
    got = await stop.latestNow('board');               // back: a tap 2 s later, the file comes
    const bg = boardAsks;
    await stop.latest('board');                        // (the background reader would still wait)
    ok(a === null && boardAsks === bg, `the background reader still waits after a failure (${boardAsks} asks)`);
    stop();
  });
  ok(got !== null && boardAsks === 5, `a tap right after failures asks again at once and gets the file (${boardAsks} asks, ${got ? 'got it' : 'nothing'})`);
}
// 10. a train reported gone with the very time of its last position (Codex's point 12 before version 1: the fetcher
// takes it, fetcher/state.mjs addRecords, and lists the train as gone for two minutes; the page dropped every row not
// newer than the last, so an open page kept the train until its own timeout). Passed on, and only once.
{
  const got = [];
  await fast(async (sleep) => {
    const T = Date.now() - 4000, goneFrom = Date.now() + 12000;
    site({ fill: made => ({ trains: [['501/2026-12-04', '501', 18.05, 59.33, 0, 90, made - T, made >= goneFrom ? 1 : 0]] }) });
    const stop = startFilesSource('http://site/', handlers({ onRecords: recs => got.push(...recs.map(r => (r.gone ? 'gone' : 'there'))) }));
    await sleep(45000);
    stop();
  });
  ok(got.join() === 'there,gone', `a train reported gone with the time of its last position is passed on, once (${got.join() || 'nothing'})`);
}
// 11. a passing whose planned time was corrected (Codex's point 13): passed 10:06, planned 10:00 then 10:05, so 6
// minutes late becomes 1. The fetcher keeps one row per train, station and activity, the newest; the page keyed it
// with its time and kept the first, so an open page said 6 while one opened later said 1. Both say 1 now; a row that
// comes again unchanged is not passed on again; and an older file read after a newer one (the passings file of the
// last 90 minutes, read after the first live file) does not bring the old row back.
{
  const open = [], later = [], older = [];
  await fast(async (sleep) => {
    const at = Date.now() - 60000, fixedFrom = Date.now() + 12000;
    const row = m => ['77/2026-12-04', m, 'Cst', at, null, 'Avgang'];
    site({ fill: made => ({ passings: [row(made >= fixedFrom ? 1 : 6)] }) });
    const a = startFilesSource('http://site/', handlers({ onPassings: l => open.push(...l.map(p => p.minutes)) }));
    await sleep(30000);
    const b = startFilesSource('http://site/', handlers({ onPassings: l => later.push(...l.map(p => p.minutes)) }));
    await sleep(15000);
    a(); b();
    // (the live file has the corrected row; the passings file it names was made a minute before, with the first one)
    site({ fill: () => ({ passings: [row(1)] }), files: { passings: 'passings-1.json' },
      other: n => (n === 'passings-1.json' ? { v: FORMAT, t: Date.now() - 60000, kind: 'passings', passings: [row(6)] } : null) });
    const c = startFilesSource('http://site/', handlers({ onPassings: l => older.push(...l.map(p => p.minutes)) }));
    await sleep(15000);
    c();
  });
  ok(open.join() === '6,1' && later.join() === '1', `a passing whose planned time was corrected replaces the first on an open page (the open page: ${open.join(' then ') || 'nothing'}; one opened later: ${later.join(' then ') || 'nothing'})`);
  ok(older.join() === '1', `an older passings file read after a newer live file does not bring the old row back (${older.join(' then ') || 'nothing'})`);
}
// 12. a long visit (the review before version 1, r1's point 3): every file the page read stayed in its memory until
// 400 newer ones had pushed it out, the planned routes among them (a new whole file every 10 minutes, megabytes each,
// and one of additions every minute). Six hours on the pretend clock, the names changing as the fetcher's do, a train's
// card asked every 5 minutes: the page keeps a handful of files, every planned file is still read (once), and the
// card answers every time.
{
  let most = 0, planned = 0, cards = 0, taps = 0, names = [];
  await fast(async (sleep) => {
    const card = `card-${groupOf('501')}`, MIN = 60000;
    const asked = site({
      files: made => ({ planned: `planned-${Math.floor(made / (10 * MIN))}.json`, 'planned-add': `planned-add-${Math.floor(made / MIN)}.json`,
        'taps-add': `taps-add-${Math.floor(made / 30000)}.json`, [card]: `${card}-${Math.floor(made / (16 * MIN))}.json` }),
      other: n => (n.startsWith('planned') ? { v: FORMAT, t: Date.now(), rows: [['501/2026-12-04', 'Cst', 'D', Date.now()]], brands: {} }
        : n.startsWith('stations') ? { stations: [] }
        : n.startsWith('taps-add') ? { v: 1, t: Date.now(), kind: 'taps-add', b: 0, d: [], r: [] }
        : n.startsWith(card) ? encodeRows([{ OperationalTrainNumber: '501', AdvertisedTrainIdent: '501', ScheduledDepartureDateTime: '2026-12-04T00:00:00.000+01:00',
          LocationSignature: 'Cst', ActivityType: 'Avgang', Advertised: true, AdvertisedTimeAtLocation: new Date(Date.now()).toISOString() }], { v: 1, t: Date.now(), kind: card })
        : null) });
    const stop = startFilesSource('http://site/', handlers({ onPlanned: () => planned++ }));
    const tap = filesTapAsker(kind => stop.latestNow(kind), () => Date.now());
    for (let i = 0; i < 6 * 12; i++) {
      await sleep(5 * MIN);
      taps++;
      const a = await tap('route', { by: 'number', value: '501', date: '2026-12-04' }).catch(() => null);
      if (a?.TrainAnnouncement.length === 1) cards++;
      most = Math.max(most, stop.sizes().cache);
    }
    stop();
    names = asked.map(a => a.name).filter(n => n.startsWith('planned'));
  });
  const distinct = new Set(names).size;
  ok(most <= 8, `six hours open: at most ${most} files kept at a time (want at most 8; before the fix 400, the planned routes' among them)`);
  ok(distinct >= 6 * 60 && names.length === distinct && planned === distinct, `... every planned file still read, once (${distinct} names, ${names.length} requests, ${planned} taken in)`);
  ok(cards === taps, `... and the train's card answers every time (${cards} of ${taps})`);
}
// 7d. a board's and a card's time when the timetable is stuck (2026-12-05, v1 review, Codex's point 3). The fetcher's
// timetable has its own stream of changes from Trafikverket; stuck while positions still came, the tap files went on
// being made with fresh times and the page gave the newest file's time as the answer's (asOf), so a board said its
// times were current. Now the tap files carry asOf (when the timetable was last known good) and the page gives that.
// First the reader alone, on files written by hand: with the field older than the file's time, and without the field.
{
  const now = Date.parse('2026-12-05T10:00:00Z'), M = 60000, day = '2026-12-05', g = groupOf('Cst'), c = groupOf('501');
  const rows = [{ OperationalTrainNumber: '501', AdvertisedTrainIdent: '501', ScheduledDepartureDateTime: `${day}T00:00:00.000+01:00`, LocationSignature: 'Cst',
    ActivityType: 'Avgang', Advertised: true, Canceled: false, Deleted: false, AdvertisedTimeAtLocation: new Date(now + 20 * M).toISOString() }];
  const group = (t, asOf) => ({ [`board-${g}`]: encodeRows(rows, { v: 1, t, kind: `board-${g}`, ...asOf }), [`day-${g}`]: encodeRows(rows, { v: 1, t, kind: `day-${g}`, ...asOf }),
    [`card-${c}`]: encodeRows(rows, { v: 1, t, kind: `card-${c}`, ...asOf }) });
  const add = (t, asOf) => ({ 'taps-add': { v: 1, t, kind: 'taps-add', since: t - 16 * M, b: 0, d: [], r: [], ...asOf } });
  // -> the answer's time for a board, a station's day and a train's card
  const times = async (files) => {
    const tap = filesTapAsker(async kind => files[kind] ?? null, () => now);
    setTapAsker(tap);
    const board = await fetchBoard('Cst', 'Avgang', now, 4), dayRows = await fetchStationDay('Cst', 'Avgang', now);
    const card = await tap('route', { by: 'number', value: '501', date: day });
    return board.length === 1 && dayRows.length === 1 && card.TrainAnnouncement.length === 1 ? [board.asOf, dayRows.asOf, card.asOf] : [];
  };
  const same = (list, t) => list.length === 3 && list.every(x => x === t);
  const stuckAt = now - 25 * M;
  const stuck = await times({ ...group(now - 3 * M, { asOf: stuckAt }), ...add(now - 20000, { asOf: stuckAt }) });
  ok(same(stuck, stuckAt), `the timetable stuck for 25 minutes, the files made 20 s ago: a board, a station's day and a card give the time it was last good, not the file's (${stuck.map(x => Math.round((now - x) / 1000)).join(' / ')} s ago)`);
  const older = await times({ ...group(now - 3 * M), ...add(now - 20000) });
  ok(same(older, now - 20000), `files without the field (an older fetcher): the newest file's own time, as before (${older.map(x => Math.round((now - x) / 1000)).join(' / ')} s ago)`);
  const well = await times({ ...group(now - 3 * M, { asOf: now - 3 * M }), ...add(now - 20000, { asOf: now - 20000 }) });
  ok(same(well, now - 20000), `the timetable up to date (the field is the file's time): as before (${well.map(x => Math.round((now - x) / 1000)).join(' / ')} s ago)`);
  const noAdd = await times(group(now - 3 * M, { asOf: stuckAt })), noAddOld = await times(group(now - 3 * M));
  ok(same(noAdd, stuckAt) && same(noAddOld, now - 3 * M), `no changes file: the group file's field, and without it the group file's time (${noAdd.map(x => Math.round((now - x) / 60000)).join(' / ')} and ${noAddOld.map(x => Math.round((now - x) / 60000)).join(' / ')} min ago)`);
  const odd = await times({ ...group(now - 3 * M), ...add(now - 20000, { asOf: now + 5 * M }) });
  ok(same(odd, now - 20000), 'a field later than the file\'s own time is not believed: the file\'s time');
  const msg = at => filesTapAsker(async kind => (kind === 'messages' ? { v: 1, kind: 'messages', t: now - 30000, at, messages: [['Cst', 'Hissen är avstängd', null, null, 'Normal']] } : null), () => now)('messages', { sig: 'Cst' });
  const m1 = await msg(now - 40 * M), m2 = await msg(null);
  ok(m1.asOf === now - 40 * M && m1.TrainStationMessage.length === 1 && m2.asOf === now - 30000, `station messages: the time Trafikverket last answered them (40 min ago), not the file's; never answered: the file's time`);
}
// ... and with the fetcher's own timetable (fetcher/timetable.mjs), tap files (fetcher/tap-round.mjs) and shelf, against
// a pretend Trafikverket on the pretend clock: the days load, the changes are answered (asked every 10 s: the pretend
// answers give no stream address), then the changes get no answer for 12 minutes while the tap files go on being made.
{
  const realFetch = globalThis.fetch;
  const res = {};
  let changesOk = true, tt = null;
  await fast(async (sleep) => {
    const M = 60000, day = swedishDay(Date.now());
    const row = { OperationalTrainNumber: '501', AdvertisedTrainIdent: '501', ScheduledDepartureDateTime: `${day}T00:00:00.000+01:00`, LocationSignature: 'Cst', ActivityType: 'Avgang',
      Advertised: true, AdvertisedTimeAtLocation: new Date(Date.now() + 40 * M).toISOString(), ModifiedTime: new Date(Date.now() - M).toISOString() };
    globalThis.fetch = async (url, opts = {}) => {
      const body = String(opts.body ?? '');
      if (body.includes('changeid=') && !changesOk) throw new Error('pretend: no answer to the changes');
      // (a day's load gets the one train; the changes, the messages and the deleted stops nothing)
      return { ok: true, status: 200, headers: { get: () => null },
        json: async () => ({ RESPONSE: { RESULT: [{ TrainAnnouncement: body.includes('name="ScheduledDepartureDateTime"') ? [row] : [], INFO: { LASTCHANGEID: '7' } }] } }) };
    };
    try {
      tt = createTimetable({ log: () => {} });
      const shelf = createShelf(), round = createTapRound({ timetable: tt, shelf, breather: async () => {} });
      const fileOf = kind => { const n = shelf.names()[kind]; return n ? JSON.parse(shelf.get(n).json) : null; };
      setTapAsker(filesTapAsker(async kind => fileOf(kind), () => Date.now()));
      await sleep(2 * M);                       // the days loaded (a question a second), the changes answered
      await round.tick();
      const t1 = Date.now(), b1 = await fetchBoard('Cst', 'Avgang', t1, 4);
      res.fresh = tt.ready() && b1.length === 1 && b1.asOf === t1 && fileOf('taps-add')?.asOf === t1 && tt.stats().goodAgo <= 15;
      res.every = shelf.all().length > 90 && shelf.all().every(([, f]) => { const j = JSON.parse(f.json); return j.asOf === j.t; });
      changesOk = false;                        // Trafikverket's changes stop answering; everything else goes on
      const from = Date.now();
      await sleep(12 * M);
      await round.tick();
      const t2 = Date.now(), b2 = await fetchBoard('Cst', 'Avgang', t2, 4), a2 = fileOf('taps-add');
      res.stuck = b2.length === 1 && a2.t === t2 && b2.asOf <= from && b2.asOf > from - 15000 && fileOf(`board-${groupOf('Cst')}`).t <= t2;
      res.ago = Math.round((t2 - b2.asOf) / 1000); res.goodAgo = tt.stats().goodAgo;
      changesOk = true;                         // answered again (the next try at most a minute later)
      await sleep(90000);
      await round.tick();
      const t3 = Date.now(), b3 = await fetchBoard('Cst', 'Avgang', t3, 4);
      res.back = b3.length === 1 && b3.asOf === t3 && tt.stats().goodAgo <= 60;
    } finally { tt?.stop(); globalThis.fetch = realFetch; }
  });
  ok(res.fresh && res.every, `the fetcher's tap files while Trafikverket answers: every file's asOf is its own time, the board's time is now (${res.fresh}, ${res.every})`);
  ok(res.stuck && res.goodAgo >= 715 && res.goodAgo <= 740, `Trafikverket's timetable changes unanswered for 12 minutes, the tap files still made: the board says as of ${res.ago} s ago, the fetcher's status ${res.goodAgo} s`);
  ok(res.back, 'the changes answered again: the board\'s time is now again');
}
// 8. the text protector.
ok(esc(`<b>"Sto'ck" & co</b>`) === '&lt;b&gt;&quot;Sto&#39;ck&quot; &amp; co&lt;/b&gt;', 'station names and ids are shown as typed (& < > " \')');

console.log(failed ? `files check FAILED (${failed})` : 'files check ok');
process.exit(failed ? 1 : 0);
