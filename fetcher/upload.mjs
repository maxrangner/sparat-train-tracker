// Puts the fetcher's files into Cloudflare R2, bucket sparat-data (since 2026-12-07, docs/cloudflare-move.md step 3;
// until then one.com over SFTP). Each file is one PUT of its whole packed (gzip) contents, at the bucket's root under
// its own name, with Content-Encoding gzip and Cache-Control max-age=300; a PUT is whole or nothing, so a page never
// reads half a file (no temporary name). Old names are deleted (free at R2) when the shelf lets go of them. A line
// that fails (no answer in CALL_MS, a network error, 408, 429, 5xx) is a break: R2 is looked at again (1 s, 2 s, 5 s
// ... 30 s) and the waiting files go then: the newest live file first, then only the newest of each kind, deletes
// last (order() below).
// While the line is down the waiting list doesn't grow (2026-11-19, TODO 40; Codex's beta review point 4): a file the
// shelf lets go of before it was sent is simply forgotten (its upload and its delete both dropped), so only what is
// still current waits, plus the deletes of files already in the bucket. A file R2 refuses (any other 4xx) is tried
// again, 3 times in all, 5 s apart. Not while R2 refuses file after file (files of two names or more in a row, none
// through between, REFUSED_MIN below): those refusals are no tries, the files wait and nothing is given up.
// The live file names only files that are in the bucket (2026-11-21, TODO 40's rest): names() gives, per kind, the
// newest file uploaded and not yet let go by the shelf. A file still on its way is named by the first live file made
// after it arrived; one refused 3 times is never named (the one before it stays named).
// Every 10 minutes the bucket is swept of our files nobody needs (also those left by an earlier run; the day's history
// files are kept a day after their slot, whichever run made them).
//
// Only Spårat's own files, never anything else:
// - The key (R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY) opens only the bucket sparat-data (the Linux PC's key is made so,
//   docs/cloudflare-move.md step 9): the page's bucket can't be touched with it.
// - Before anything is written, after every break and at every sweep, the bucket must hold Spårat's marker
//   .sparat-data (tools/deploy.mjs mark puts it there). Otherwise nothing is written or deleted; the reason goes to the
//   log and the status (the monitor mails it), and the bucket is looked at again in 10 minutes.
// - Only names the fetcher makes are written or deleted (NAME below); anything else asked of it is refused.
// - A write cap (cost guard 4, Max 2026-12-07: no surprise bills): past WRITE_CAP writes in a Swedish day nothing
//   more is written that day (deletes go on: they are free), told in the status (writeCap: since when) and mailed by
//   the monitor. Normal is about 34,000 a day.
// Kept over a restart (2026-12-08, the review of the move, Max: all picked), in stateDir (--state-dir, /var/lib/sparat):
// - writes-today.json: the day's count of writes ({ day, writes }), saved every 100 writes and at the cap, read at the
//   start: a restart (or a crash loop) no longer gets a fresh cap for the same day;
// - unsent/<name>: each day's history file until it is in the bucket (they are Rewind's only copy of their quarter):
//   a restart while R2 was out, or past the cap, no longer loses them; at the start they are sent first thing, those
//   past their keep time deleted.
// Fairness (the same review): while R2 is slow (a write taking longer than the 5 s between live files) a live file
// was always waiting and went first, so nothing else was ever sent: after each live file one other file goes.
import { readFileSync, writeFileSync, renameSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { HISTORY_MS, historyUntil } from '../src/live-file.js';
import { swedishDay, midnightOf, addDays } from '../src/clock.js';
import { createR2, r2Settings, DATA_BUCKET } from './r2.mjs';

const WAITS = [1000, 2000, 5000, 10000, 30000];
const TRIES = 3, TRY_AGAIN_MS = 5000;   // a refused file
const REFUSED_WAIT = 10 * 60000;
// Every write refused (2026-12-05, v1 review r7-9; at one.com its web space full): a state of its own once REFUSED_MIN
// writes in a row were refused, over REFUSED_AFTER_MS, with none through in between (one odd file refused among others
// that arrive is not it): told in the status (writesRefused: R2's answer; writesRefusedSince; the monitor mails it),
// the waiting files held as while offline, and one file (the newest live file) tried every REFUSED_TRY_MS. The first
// write that works ends it and the rest follows as after a break. uploadStuck does not restart for it.
// Its first minute, before it is known: from the second file refused in a row (two names or more, none through
// between) a refusal is not counted as a try; one file (the newest live file) is tried every TRY_AGAIN_MS until a
// write works or the state takes over. One file refused alone keeps its 3 tries.
const REFUSED_MIN = 5, REFUSED_AFTER_MS = 60000, REFUSED_TRY_MS = 60000;
export const WRITE_CAP = 60000;
export const MARK = '.sparat-data';
// The kinds of file the fetcher makes (the name's start; \d\d: a group's two digits). Also the data address's rule at
// Cloudflare (tools/cloudflare.mjs DATA_PREFIXES): only these names reach the bucket.
export const KINDS = ['live', 'passings', 'passings-add', 'planned', 'planned-add', 'disruptions', 'stats', 'arrivals', 'arrivals-add',
  'stations', 'card-\\d\\d', 'board-\\d\\d', 'day-\\d\\d', 'taps-add', 'taps-index', 'messages', 'history', 'daysum'];
export const NAME = new RegExp(`^(${KINDS.join('|')})-\\d+\\.json$`);
export const DATA_HEADERS = { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'Cache-Control': 'public, max-age=300' };
// The day's history files are made once and never change (fetcher/history.mjs: one per 15 minutes, put when it ends),
// and Rewind reads a day of them: kept a day, by browsers and Cloudflare, not asked again every 5 minutes (2026-12-08,
// the review of the move).
export const HISTORY_HEADERS = { ...DATA_HEADERS, 'Cache-Control': 'public, max-age=86400, immutable' };
export const headersFor = name => (name.startsWith('history-') ? HISTORY_HEADERS : DATA_HEADERS);
// Every request has a time limit (2026-11-24, TODO 69: one write one.com never answered held the uploads 90 minutes).
// Past it the line counts as broken: R2 is looked at again, the file waits.
export const CALL_MS = 30000;

// Looks for the marker, writing nothing (the self-check, fetcher/self-check.mjs): null when the bucket is Spårat's,
// otherwise why not. Throws on a failure (R2Error).
export async function markerCheck(cfg, { fetch, callMs = CALL_MS } = {}) {
  const r2 = createR2(cfg, DATA_BUCKET, { fetch, callMs });
  return (await r2.head(MARK)).status === 200 ? null : `the bucket ${DATA_BUCKET} has no ${MARK}: not Spårat's (nothing is written)`;
}

// The order of the waiting jobs, so the map comes back first after a break (2026-11-18: after 40 minutes offline
// 1708 jobs waited, sent oldest first, and the map stayed empty ~3 minutes after the connection was back).
// The live files name the newest file of every kind (since 2026-11-21 only once it is in the bucket: names() below;
// puts are queued in the order they are made). So: the newest live file goes first (2026-12-04, v1 review r7-3: behind
// a round of ~96 tap files it waited 20-50 s), then of the files waiting before it only the newest of each kind (the
// next live files name them), then the files made after it; deletes last. Older files are never sent (no live file
// names them), and their deletes are dropped (nothing there to delete).
// Except the day's history files (2026-11-22): every one waiting goes, right after the newest of each kind (a page
// works their names out from the clock, and each 15 minutes of the day is only in its own file).
// -> { jobs, skipped: puts not sent }
export function order(queue) {
  let last = -1;
  for (let i = queue.length - 1; i >= 0 && last < 0; i--) if (queue[i].op === 'put' && queue[i].f.kind === 'live') last = i;
  if (last < 0) return { jobs: queue, skipped: 0 };
  const newest = new Map();   // kind -> index of its newest put before the live file
  for (let i = 0; i < last; i++) if (queue[i].op === 'put') newest.set(queue[i].f.kind, i);
  const before = [], days = [], after = [], removes = [], dropped = new Set();
  queue.forEach((q, i) => {
    if (q.op !== 'put') removes.push(q);
    else if (i > last) after.push(q);
    else if (i < last) {
      if (q.f.kind === 'history') days.push(q);
      else if (q.f.kind !== 'live' && newest.get(q.f.kind) === i) before.push(q); else dropped.add(q.name);
    }
  });
  return { jobs: [queue[last], ...before, ...days, ...after, ...removes.filter(q => !dropped.has(q.name))], skipped: dropped.size };
}

// The fetcher's own last resort (2026-11-24, the hang review, finding 3): nothing reached the bucket for STUCK_MS
// although the internet works (Trafikverket's positions keep coming) and nothing says why. fetcher/main.mjs then exits
// and systemd starts it again; the monitor counts the restart.
export const STUCK_MS = 10 * 60000;
// Not while the line to R2 is down and every new try fails anew (R2's own outage: a restart every 10 minutes threw
// away the shelf's history files each time; the code review of 2026-11-28). Not while R2 answers every write with a
// refusal (writesRefused; only while the refusals keep coming: no new one for 3 minutes is a restart again). Not when
// the bucket or the key is refused, nor past the day's write cap: a restart can't help those, and the monitor mails them.
export function uploadStuck(st, { now, since, lastRecordAt }) {
  if (!st || st.refused || st.loginRefused || st.writeCap) return false;
  if (!st.connected && st.lastErrorAt && now - st.lastErrorAt < 3 * 60000) return false;
  if (st.connected && st.writesRefused && st.writeRefusedAt && now - st.writeRefusedAt < 3 * 60000) return false;
  if (!lastRecordAt || now - lastRecordAt > 2 * 60000) return false;   // the internet (or Trafikverket) is out
  return now - Math.max(st.lastOkAt ?? 0, since) >= STUCK_MS;
}

export function createUploader(cfg, log, { keep = () => false, fetch = globalThis.fetch, tryAgainMs = TRY_AGAIN_MS, callMs = CALL_MS,
  refusedAfterMs = REFUSED_AFTER_MS, refusedTryMs = REFUSED_TRY_MS, writeCap = WRITE_CAP, now = () => Date.now(), stateDir = null } = {}) {
  r2Settings(cfg, '--upload');
  const r2 = createR2(cfg, DATA_BUCKET, { fetch, callMs });
  const queue = [];         // [{ op: 'put' | 'rm', name, f }]
  const stats = { ok: 0, failed: 0, removed: 0, reconnects: 0, lastOkAt: null, lastMs: null, connected: false, swept: 0,
    bytes: 0, lastError: null, lastErrorAt: null, refused: null, loginRefused: false, skipped: 0, forgotten: 0,
    writesRefused: null, writesRefusedSince: null, writeRefusedAt: null, writesToday: 0, writeCap: null };
  let writeDay = swedishDay(now()), capTimer = null;

  // The day's writes from before a restart (the top of this file).
  const capFile = stateDir ? join(stateDir, 'writes-today.json') : null;
  let capSaved = 0, capError = null;
  if (capFile) {
    try {
      const k = JSON.parse(readFileSync(capFile, 'utf8'));
      if (k?.day === writeDay && Number.isInteger(k.writes) && k.writes > 0) { stats.writesToday = capSaved = k.writes; log(`upload: ${k.writes} writes today before this start (${capFile})`); }
    } catch (e) { if (e.code !== 'ENOENT') log(`upload: ${capFile} not read (${e.message}); counting today's writes from 0`); }
  }
  function saveCap(force = false) {
    if (!capFile || (!force && stats.writesToday - capSaved < 100)) return;
    try {
      writeFileSync(`${capFile}.tmp`, JSON.stringify({ day: writeDay, writes: stats.writesToday }));
      renameSync(`${capFile}.tmp`, capFile);
      capSaved = stats.writesToday; capError = null;
    } catch (e) { if (capError !== e.message) log(`upload: today's writes not kept on disk (${e.message})`); capError = e.message; }
  }
  // The day's history files until they are in the bucket.
  const unsentDir = stateDir ? join(stateDir, 'unsent') : null;
  const isHistory = name => name.startsWith('history-');
  function keepUnsent(name, gz) {
    if (!unsentDir || !isHistory(name)) return;
    try { mkdirSync(unsentDir, { recursive: true }); writeFileSync(join(unsentDir, name), gz); }
    catch (e) { log(`upload: ${name} not kept on disk until sent (${e.message})`); }
  }
  function dropUnsent(name) {
    if (!unsentDir || !isHistory(name)) return;
    try { unlinkSync(join(unsentDir, name)); } catch { /* not there */ }
  }
  // Writes R2 refused in a row with none through between, and since when; refusedOne: the first file of that row,
  // refusedSeveral: files of two names or more are in it; holdUntil: while write after write is refused, when the
  // next file is tried (work() does nothing before it).
  let refusedRun = 0, refusedFrom = null, refusedOne = null, refusedSeveral = false, holdUntil = 0, holdTimer = null;
  function hold(ms) {
    if (closing) return;
    holdUntil = Date.now() + ms;
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => { holdTimer = null; holdUntil = 0; work(); }, ms);
  }
  // session: a fresh object after each good look at the marker, null while broken; a work loop runs on one session
  // only (busyOn), so a late answer from before a break is never counted twice (the hang review, finding 2).
  let session = null, checking = null, busyOn = null, closing = false, tries = 0, sweepTimer = null, retryTimer = null, sweepAgain = null;
  let sending = null;               // the job being sent now
  const again = new Map();          // name -> timer: a refused file waiting for its next try
  // What is in the bucket: kind -> its files uploaded and not let go of yet, [{ name, n (the time in its name) }],
  // oldest first. Live files are not kept here (they are never named).
  const onSite = new Map();
  const madeOf = name => Number(/-(\d+)\.json$/.exec(name)?.[1] ?? 0);
  // The file of a kind left in the bucket by the run before, named by this run's live files until it has put one of its
  // own there (2026-12-05, Codex's point 4): only the stations (they change a few times a year) and the day's overview
  // (while its day is still Rewind's). Known from the sweep's listing (the first a minute after the start).
  const NAMED_FROM_BEFORE = { stations: Infinity, daysum: 24 * 3600000 };
  const fromBefore = new Map();   // kind -> the name
  function arrived(kind, name) {
    if (kind === 'live') return;
    fromBefore.delete(kind);
    const l = onSite.get(kind) ?? [];
    if (!l.some(x => x.name === name)) { l.push({ name, n: madeOf(name) }); l.sort((a, b) => a.n - b.n); }
    onSite.set(kind, l);
  }
  function left(name) {
    for (const [kind, l] of onSite) {
      const i = l.findIndex(x => x.name === name);
      if (i < 0) continue;
      l.splice(i, 1);
      if (!l.length) onSite.delete(kind);
      return;
    }
  }
  let blockedUntil = 0;   // breakFor(): a pretend outage (the live test)

  // Looks at the marker; a good answer opens a new session and the work goes on.
  async function check() {
    retryTimer = null;
    if (closing || checking) return;
    if (Date.now() < blockedUntil) { retryTimer = setTimeout(check, blockedUntil - Date.now()); return; }
    const me = checking = {};
    let st;
    try { st = (await r2.head(MARK)).status; } catch (e) { if (checking === me) { checking = null; broken(e, true); } return; }
    if (checking !== me || closing) return;
    checking = null;
    if (st !== 200) return refuse(`the bucket ${DATA_BUCKET} has no ${MARK}: not Spårat's`);
    session = {};
    if (tries || stats.refused || stats.loginRefused) log(`upload: R2 answers${tries ? ` again after ${tries} tries` : ''}; ${DATA_BUCKET} is Spårat's bucket`);
    tries = 0; stats.connected = true; stats.refused = null; stats.loginRefused = false;
    work();
  }
  // The bucket isn't Spårat's (or isn't there): nothing is written; look again in 10 minutes (a fix needs no restart).
  function refuse(why) {
    if (stats.refused !== why) log(`upload: REFUSED, nothing is written: ${why}. Looking again in 10 minutes.`);
    stats.refused = why; stats.lastError = why; stats.lastErrorAt = Date.now(); stats.connected = false;
    session = null;
    if (!closing) { clearTimeout(retryTimer); retryTimer = setTimeout(check, REFUSED_WAIT); }
  }
  // A failed line or refused keys: the session ends, R2 is looked at again later.
  function broken(e, fromCheck = false) {
    if (closing || (!session && !fromCheck)) return;
    session = null; stats.connected = false;
    if (e?.kind === 'bucket') return refuse(`the bucket ${DATA_BUCKET} is not there (${e.message})`);
    // Refused keys are looked at every 10 minutes, not every 30 s, and said plainly.
    // (a clock far off is refused as keys are: said as what it is; 2026-12-08, the review of the move)
    const login = e?.kind === 'keys' || e?.kind === 'clock';
    const wait = login ? REFUSED_WAIT : WAITS[Math.min(tries, WAITS.length - 1)];
    stats.lastError = e?.kind === 'keys' ? `R2 refused the keys (R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY wrong, revoked, or without write right on ${DATA_BUCKET}): ${e.message}` : String(e?.message ?? e);
    stats.lastErrorAt = Date.now(); stats.loginRefused = login;
    if (login || tries === 0 || tries % 10 === 0) log(`upload: ${stats.lastError}; looking again in ${wait / 1000} s`);
    tries++; stats.reconnects++;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(check, wait);
  }

  // The day's write cap: a new Swedish day starts the count again.
  function capped() {
    const day = swedishDay(now());
    if (day !== writeDay) {
      writeDay = day; stats.writesToday = 0; saveCap(true);
      if (stats.writeCap) { log(`upload: a new day: writing again (the cap of ${writeCap} was reached at ${new Date(stats.writeCap).toLocaleTimeString('sv-SE')})`); stats.writeCap = null; }
    }
    if (stats.writesToday < writeCap) return false;
    if (!stats.writeCap) {
      stats.writeCap = now();
      saveCap(true);
      log(`upload: WRITE CAP: ${writeCap} writes today (normal is about 36,600): nothing more is written until midnight. Deletes go on.`);
    }
    if (!capTimer && !closing) {
      capTimer = setTimeout(() => { capTimer = null; work(); }, Math.max(1000, midnightOf(addDays(writeDay, 1)) - now() + 1000));
    }
    return true;
  }

  const done = job => { const i = queue.indexOf(job); if (i >= 0) queue.splice(i, 1); };

  // One loop per session, on that session only: it stops when the session is no longer the kept one.
  async function work() {
    const s = session;
    if (!s || busyOn === s) return;
    if (Date.now() < holdUntil) return;   // write after write refused: the next try has its own timer (hold() above)
    busyOn = s;
    const mine = () => session === s;
    let afterLive = false;   // the last file sent was a live file (fairness, the top of this file)
    while (queue.length && mine()) {
      // Every write refused: only the newest live file is tried; the waiting list is left as it is, as while offline.
      const trying = stats.writesRefusedSince !== null;
      if (queue.length > 1 && !trying) {
        const { jobs, skipped } = order(queue);
        queue.splice(0, queue.length, ...jobs);
        if (skipped) { stats.skipped += skipped; if (skipped >= 10) log(`upload: ${skipped} waiting files out of date, not sent`); }
      }
      const isLive = q => q.op === 'put' && q.f.kind === 'live';
      if (afterLive && !trying && isLive(queue[0])) {
        const i = queue.findIndex(q => !isLive(q));
        if (i > 0) queue.unshift(queue.splice(i, 1)[0]);
      }
      let job = queue[0];
      if (trying) {
        let put = null;
        for (let i = queue.length - 1; i >= 0; i--) {
          if (queue[i].op !== 'put') continue;
          put ??= queue[i];
          if (queue[i].f.kind === 'live') { put = queue[i]; break; }
        }
        job = put ?? queue[0];
      }
      // Past the day's cap: only deletes; the puts wait (the shelf forgets them as it lets go) until midnight.
      if (job.op === 'put' && capped()) {
        const rm = queue.find(q => q.op === 'rm');
        if (!rm) break;
        job = rm;
      }
      const t = Date.now();
      sending = job;
      try {
        if (job.op === 'put') {
          await r2.put(job.name, job.f.gz, headersFor(job.name));   // packed: R2 hands it out as it is, saying gzip
          if (!mine()) break;                                // the session changed meanwhile: the job waits for the new loop
          stats.ok++; stats.writesToday++; stats.lastOkAt = Date.now(); stats.lastMs = Date.now() - t; stats.bytes += job.f.gz.length;
          saveCap();
          dropUnsent(job.name);
          arrived(job.f.kind, job.name);
          if (stats.writesRefusedSince !== null) log(`upload: R2 takes writes again (refused since ${new Date(stats.writesRefusedSince).toLocaleTimeString('sv-SE')}); sending what waits`);
          refusedRun = 0; refusedFrom = null; refusedOne = null; refusedSeveral = false; holdUntil = 0; stats.writesRefused = null; stats.writesRefusedSince = null;
        } else {
          await r2.del(job.name);   // already gone: fine
          if (!mine()) break;
          stats.removed++;
          left(job.name);
        }
        done(job);
        afterLive = job.op === 'put' && job.f.kind === 'live';
      } catch (e) {
        stats.failed++; stats.lastError = e.message; stats.lastErrorAt = Date.now();
        if (!mine()) break;                // a break meanwhile: the job waits for the next session
        if (e.kind !== 'refused') { broken(e); break; }   // the line, the keys or the bucket: the job waits
        if (job.op === 'put') {
          // R2 answered the write with a refusal. Every write, for a while: the state of its own (REFUSED_MIN above).
          const at = Date.now();
          refusedRun++; refusedFrom ??= at; stats.writeRefusedAt = at;
          const first = !refusedSeveral;
          if (refusedRun === 1) refusedOne = job.name; else if (job.name !== refusedOne) refusedSeveral = true;
          if (stats.writesRefused === null && refusedRun >= REFUSED_MIN && at - refusedFrom >= refusedAfterMs && !closing) {
            stats.writesRefusedSince = refusedFrom;
            log(`upload: R2 has refused every write for ${Math.round((at - refusedFrom) / 1000)} s (${refusedRun} in a row, the last: ${e.message}). ` +
              `The files that wait are kept, none is given up for it, and the fetcher does not restart: one file is tried every ${refusedTryMs / 1000} s until writes work again.`);
          }
          if (stats.writesRefusedSince !== null) {
            stats.writesRefused = String(e.message || 'no reason given').slice(0, 200);
            hold(refusedTryMs);
            break;
          }
          if (refusedSeveral && !closing) {
            if (first) log(`upload: put ${job.name}: ${e.message}; the second file refused in a row, none through between: these wait (not counted as tries, not given up), one file is tried every ${tryAgainMs / 1000} s`);
            hold(tryAgainMs);
            break;
          }
        }
        done(job);                          // a job R2 refuses is tried a few times, not forever
        job.tries = (job.tries ?? 1) + 1;
        if (job.op === 'put' && job.tries <= TRIES && !closing) {
          log(`upload: put ${job.name}: ${e.message}; trying again in ${tryAgainMs / 1000} s`);
          again.set(job.name, setTimeout(() => { again.delete(job.name); queue.push(job); work(); }, tryAgainMs));
        } else { log(`upload: ${job.op} ${job.name}: ${e.message}${job.op === 'put' ? `; given up after ${TRIES} tries` : ''}`); dropUnsent(job.name); }
      } finally { if (sending === job) sending = null; }
    }
    if (busyOn === s) busyOn = null;
  }

  // Our files in the bucket that nobody needs any more: older than 5 minutes and not kept by the shelf. A history file
  // stays until its keep time (a day after its slot; src/live-file.js historyUntil) even when this run's shelf never had
  // it. The newest file of a kind stays while this run has none of that kind in the bucket (2026-12-05, Codex's point
  // 4). Not live files and not history files. At most one file per kind stays so.
  // The marker is looked at first: removed, nothing more is written (within 10 minutes).
  const kindOf = name => name.replace(/-\d+\.json$/, '');
  async function sweep() {
    const s = session;
    if (!s) return;
    if (stats.writesRefusedSince !== null) return;   // every write refused: the deletes wait too, so none is listed twice
    if (busyOn === s) { if (!sweepAgain && !closing) sweepAgain = setTimeout(() => { sweepAgain = null; sweep(); }, 5000); return; }
    try {
      if ((await r2.head(MARK)).status !== 200) { if (session === s) refuse(`the bucket ${DATA_BUCKET} has no ${MARK} any more: not Spårat's`); return; }
      const list = (await r2.list('', { delimiter: '/' })).keys.map(k => k.key);
      if (session !== s) return;
      const at = Date.now();
      const lastOf = new Map();   // kind -> the newest file in the bucket, of the kinds this run has nothing of there
      for (const name of list) {
        if (!NAME.test(name)) continue;
        const kind = kindOf(name);
        if (kind === 'live' || kind === 'history' || onSite.has(kind)) continue;
        if (!lastOf.has(kind) || madeOf(name) > madeOf(lastOf.get(kind))) lastOf.set(kind, name);
      }
      fromBefore.clear();
      for (const [kind, name] of lastOf) if (at - madeOf(name) <= (NAMED_FROM_BEFORE[kind] ?? -1)) fromBefore.set(kind, name);
      for (const name of list) {
        if (!NAME.test(name)) continue;
        if (keep(name)) continue;
        if (lastOf.get(kindOf(name)) === name) continue;
        const n = madeOf(name);
        const made = name.startsWith('live-') ? n * 5000 : name.startsWith('history-') ? n * HISTORY_MS : n;
        if (at - made < 5 * 60000) continue;
        if (name.startsWith('history-') && at <= historyUntil(made)) continue;
        if (queue.some(q => q.op === 'rm' && q.name === name)) continue;
        queue.push({ op: 'rm', name }); stats.swept++;
      }
      work();
    } catch (e) {
      log(`upload: sweep: ${e.message}`);
      if (e.kind && e.kind !== 'refused' && session === s) broken(e);
    }
  }
  sweepTimer = setInterval(sweep, 10 * 60000);
  const firstSweep = setTimeout(sweep, 60000);

  // Only names the fetcher makes; anything else is a mistake and is refused (logged once per name).
  const said = new Set();
  const ours = (op, name) => {
    if (NAME.test(name)) return true;
    if (!said.has(name)) { said.add(name); log(`upload: refused to ${op} "${name}": not a name the fetcher makes`); }
    return false;
  };

  // The day's history files not sent before a restart: first in the waiting list (the top of this file).
  if (unsentDir) {
    let back = 0, old = 0;
    try {
      for (const name of readdirSync(unsentDir)) {
        if (!NAME.test(name) || !isHistory(name)) continue;
        if (Date.now() > historyUntil(madeOf(name) * HISTORY_MS)) { dropUnsent(name); old++; continue; }
        queue.push({ op: 'put', name, f: { kind: 'history', gz: readFileSync(join(unsentDir, name)) } }); back++;
      }
    } catch (e) { if (e.code !== 'ENOENT') log(`upload: ${unsentDir} not read (${e.message})`); }
    if (back || old) log(`upload: ${back} history file(s) not sent before this start go now${old ? `; ${old} past their keep time deleted` : ''}`);
  }

  check();
  return {
    add(name, f) { if (ours('write', name)) { queue.push({ op: 'put', name, f }); keepUnsent(name, f.gz); work(); } },
    // Let go of by the shelf: a file still waiting to be sent (or to be tried again) is forgotten, nothing to delete;
    // one being sent right now, or already sent, is deleted.
    remove(name) {
      if (!ours('delete', name)) return;
      left(name);   // no longer named (its delete may still wait)
      dropUnsent(name);
      const i = queue.findIndex(q => q.op === 'put' && q.name === name);
      if (i >= 0 && queue[i] !== sending) { queue.splice(i, 1); stats.forgotten++; return; }
      if (again.has(name)) { clearTimeout(again.get(name)); again.delete(name); stats.forgotten++; return; }
      queue.push({ op: 'rm', name }); work();
    },
    stats: () => ({ ...stats, waiting: queue.length }),
    // kind -> the newest file of that kind in the bucket, for the live file (fetcher/main.mjs liveTick): this run's
    // own, and of a kind it has none of there yet, the one from the run before (stations, the day's overview).
    names: () => Object.fromEntries([...[...fromBefore].filter(([kind]) => !onSite.has(kind)), ...[...onSite].map(([kind, l]) => [kind, l[l.length - 1].name])]),
    sweep,
    // The live test (main.mjs --test-breaks): the session dropped and R2 not looked at for ms, like a lost internet.
    breakFor(ms) { blockedUntil = Date.now() + ms; if (session) broken(Object.assign(new Error('test break'), { kind: 'line' })); },
    close() {
      closing = true;
      saveCap(true);
      clearInterval(sweepTimer); clearTimeout(retryTimer); clearTimeout(firstSweep); clearTimeout(sweepAgain); clearTimeout(holdTimer); clearTimeout(capTimer);
      for (const t of again.values()) clearTimeout(t);
      session = null;
      return Promise.resolve();
    },
  };
}
