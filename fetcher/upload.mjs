// Puts the fetcher's files on one.com over SFTP (one.com's file upload; measured 2026-11-15, docs/data.md "one.com,
// measured"). One connection is kept open; each file is written under a temporary name and then renamed to its new
// name, so a page never reads half a file (renaming onto a NEW name works there; onto an existing one it doesn't, and
// every file has a new name anyway). Old names are deleted when the shelf lets go of them. A broken connection is
// opened again (1 s, 2 s, 5 s ... 30 s) and the waiting files go then: the newest live file first, then only the
// newest of each kind, deletes last (order() below).
// While the line is down the waiting list doesn't grow (2026-11-19, TODO 40; Codex's beta review point 4: 1,427 jobs
// and 23 MB an hour before): a file the shelf lets go of before it was sent is simply forgotten (its upload and its
// delete both dropped), so only what is still current waits, plus the deletes of files already on one.com. A file
// one.com refuses is tried again, 3 times in all, 5 s apart (it was dropped at once while the live files named it).
// Not while one.com refuses file after file (files of two names or more in a row, none through between: the start of
// a full web space, REFUSED_MIN below): those refusals are no tries, the files wait in the list and nothing is given up.
// The live file names only files that are on one.com (2026-11-21, TODO 40's rest; point 4's second half): names()
// gives, per kind, the newest file uploaded and not yet let go by the shelf. A file still on its way is named by the
// first live file made after it arrived; one refused 3 times is never named (the one before it stays named).
// Every 10 minutes the folder is swept of our files nobody needs (also those left by an earlier run; today's history
// files are kept a day after their slot, whichever run made them).
// Files go up packed (gzip, since 2026-11-16: about 5 times less to send); one.com hands them out as they are, saying
// so in a header (fetcher/data.htaccess), and browsers unpack them by themselves.
// The server's key is checked against SFTP_HOSTKEY (SHA256 fingerprints, comma-separated): a different server is
// never sent anything. Pure JavaScript (ssh2), the same on Windows and Linux.
//
// Only Spårat's own folder, never anything else (plan to beta step 1, 2026-11-17; Codex's review): the one.com login
// opens the owner's whole web space, so one typo in SFTP_DIR must not touch another site.
// - SFTP_DIR must be a plain absolute path (letters, digits, . _ - and /; no "..", no "//").
// - On every new connection, before anything is written, the folder must be what SFTP_DIR says (its real path, so no
//   link leads elsewhere), a folder, and hold Spårat's marker: a plain file named .sparat-data (tools/deploy.mjs puts
//   it there). Otherwise nothing is written or deleted; the reason goes to the log and the status (the monitor mails
//   it) and the folder is looked at again in 10 minutes. No folder is ever made here.
// - Only names the fetcher makes are written or deleted (NAME below, and the same + ".tmp"); anything else asked of
//   it is refused. Temporary files are made only if no file of that name exists ('wx'), so a planted link is never
//   written through; .htaccess is written only if it is a plain file or missing.
// These stop mistakes. Someone who had the password itself could still reach everything (the daily check finds that).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import ssh2 from 'ssh2';
import { HISTORY_MS, historyUntil } from '../src/live-file.js';

const WAITS = [1000, 2000, 5000, 10000, 30000];
const TRIES = 3, TRY_AGAIN_MS = 5000;   // a refused file
const REFUSED_WAIT = 10 * 60000;
// Every write refused (2026-12-05, v1 review r7-9): one.com lets us in and answers each write with an error (its
// space full: all the owner's sites share it). A state of its own once REFUSED_MIN writes in a row were refused, over
// REFUSED_AFTER_MS, with none through in between (one odd file refused among others that arrive is not it): told in the
// status (writesRefused: one.com's answer; writesRefusedSince; the monitor mails it), the waiting files held as while
// offline, and one file (the newest live file) tried every REFUSED_TRY_MS. The first write that works ends it and the
// rest follows as after a break. uploadStuck does not restart for it.
// Its first minute, before it is known (2026-12-05, the night's review: every file refused then still got its 3 tries
// 5 s apart and was given up, and nothing makes such a file again: a quarter's history file was a hole in Rewind for
// a day): from the second file refused in a row (two names or more, none through between) a refusal is not counted
// as a try. The file stays in the list and one file (the first in order(): the newest live file) is tried every
// TRY_AGAIN_MS until a write works or the state takes over. One file refused alone keeps its 3 tries, as before.
const REFUSED_MIN = 5, REFUSED_AFTER_MS = 60000, REFUSED_TRY_MS = 60000;
export const MARK = '.sparat-data';
export const NAME = /^(live|passings|passings-add|planned|planned-add|disruptions|stats|arrivals|arrivals-add|stations|card-\d\d|board-\d\d|day-\d\d|taps-add|taps-index|messages|history|daysum)-\d+\.json$/;
const TMP = /^(live|passings|passings-add|planned|planned-add|disruptions|stats|arrivals|arrivals-add|stations|card-\d\d|board-\d\d|day-\d\d|taps-add|taps-index|messages|history|daysum)-\d+\.json\.tmp$/;
const HTACCESS = readFileSync(new URL('./data.htaccess', import.meta.url));

const callOn = (s, fn, ...a) => new Promise((res, rej) => s[fn](...a, (e, v) => e ? rej(e) : res(v)));
// Every request on the kept connection has a time limit (2026-11-24, TODO 69: one write that one.com never answered,
// on a connection whose keepalives still worked, held the uploads from 06:27 until a restart at 08:01: no error, no
// reconnect, the map dark). Past the limit the connection counts as broken: a new one is opened, the file waits for it.
export const CALL_MS = 30000;
const noAnswer = (fn, ms) => Object.assign(new Error(`one.com: no answer to ${fn} in ${ms / 1000} s`), { noAnswer: true });
const limited = (p, ms, fn) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(noAnswer(fn, ms)), ms);
  p.then(v => { clearTimeout(t); res(v); }, e => { clearTimeout(t); rej(e); });
});
const gone = e => e?.code === 2;   // SFTP "no such file"
const verifier = cfg => {
  const pins = cfg.SFTP_HOSTKEY.split(',').map(s => s.trim().replace(/^SHA256:/, '').replace(/=+$/, ''));
  return key => pins.includes(createHash('sha256').update(key).digest('base64').replace(/=+$/, ''));
};

// Why the folder must not be used, or null when it is Spårat's.
// The folder itself must not be a link (looked at without following it), and the marker must be a plain file in it:
// whatever the path leads through, files only go where Spårat's marker is. Links above it are one.com's own (measured
// 2026-11-17: /webroots is a link, and /webroots/4506cfb2 links to /customers/…/webroots/4506cfb2), so a "real path"
// rule can't be used there.
// ask(fn, ...args): one SFTP call (with its time limit on the kept connection).
async function folderProblem(ask, dir) {
  let d;
  try { d = await ask('lstat', dir); } catch (e) { if (gone(e)) return `${dir} does not exist (it is never made here)`; throw e; }
  if (d.isSymbolicLink()) return `${dir} is a link: SFTP_DIR must be Spårat's data folder itself`;
  if (!d.isDirectory()) return `${dir} is not a folder`;
  let m;
  try { m = await ask('lstat', `${dir}/${MARK}`); } catch (e) { if (gone(e)) return `${dir} has no ${MARK}: not Spårat's folder`; throw e; }
  if (!m.isFile()) return `${dir}/${MARK} is not a plain file`;
  return null;
}

// Logs in and looks at the folder, writing nothing (the self-check, fetcher/self-check.mjs): null when it is Spårat's,
// otherwise why not.
export function folderCheck(cfg, { Client = ssh2.Client } = {}) {
  const dir = checkDir(cfg.SFTP_DIR);
  return new Promise((res, rej) => {
    const c = new Client();
    const t = setTimeout(() => { c.end(); rej(new Error('one.com: no answer in 30 s')); }, 30000);
    c.on('ready', () => c.sftp(async (e, s) => {
      try { if (e) throw e; res(await folderProblem((fn, ...a) => callOn(s, fn, ...a), dir)); } catch (err) { rej(err); } finally { clearTimeout(t); c.end(); }
    }));
    c.on('error', e => { clearTimeout(t); rej(e); });
    c.connect({ host: cfg.SFTP_HOST, port: Number(cfg.SFTP_PORT ?? 22), username: cfg.SFTP_USER, password: cfg.SFTP_PASS,
      readyTimeout: 20000, hostVerifier: verifier(cfg) });
  });
}

// The order of the waiting jobs, so the map comes back first after a break (2026-11-18: after 40 minutes offline
// 1708 jobs waited, sent oldest first, and the map stayed empty ~3 minutes after the connection was back).
// The live files name the newest file of every kind (since 2026-11-21 only once it is on one.com: names() below; puts
// are queued in the order they are made). So: the newest live file goes first (2026-12-04, v1 review r7-3: behind a
// round of ~96 tap files at 18:00, midnight, 03:30 and every start it waited 20-50 s, and pages saw nothing new; it
// names only files already on one.com, so nothing it names is among those waiting), then of the files waiting before
// it only the newest of each kind (the next live files name them), then the files made after it; deletes last.
// Older files are never sent (no live file names them), and their deletes are dropped (nothing there to delete).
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

// The fetcher's own last resort (2026-11-24, the hang review, finding 3: nothing restarted a stuck fetcher, and at
// 03:00 nobody acts on the monitor's mail): nothing reached one.com for STUCK_MS although the internet works
// (Trafikverket's positions keep coming) and nothing says why (a refused folder or login: a restart can't help those,
// and the monitor mails them). fetcher/main.mjs then exits and systemd starts it again; the monitor counts the restart.
export const STUCK_MS = 10 * 60000;
// Not either while the line to one.com is down and every new try fails anew (one.com's own outage: a restart every
// 10 minutes threw away the shelf's history files each time, and order() would have sent them all once it was back;
// the code review of 2026-11-28). Still a restart when connected without progress, or when nothing at all happens.
// Not either while one.com is connected and answers every write with a refusal (writesRefused below: the web space
// full; 2026-12-05, v1 review r7-9: a restart every 10 minutes for as long as it lasted, each one asking three days of
// timetable anew and throwing away the day's history so far, and it can't help). Only while the refusals keep coming
// (one file is tried every minute): no new refusal for 3 minutes and still nothing through is a restart again.
export function uploadStuck(st, { now, since, lastRecordAt }) {
  if (!st || st.refused || st.loginRefused) return false;
  if (!st.connected && st.lastErrorAt && now - st.lastErrorAt < 3 * 60000) return false;
  if (st.connected && st.writesRefused && st.writeRefusedAt && now - st.writeRefusedAt < 3 * 60000) return false;
  if (!lastRecordAt || now - lastRecordAt > 2 * 60000) return false;   // the internet (or Trafikverket) is out
  return now - Math.max(st.lastOkAt ?? 0, since) >= STUCK_MS;
}

// The folder setting: a plain absolute path; returns it without a trailing slash, or throws.
export function checkDir(raw) {
  const dir = String(raw ?? '').replace(/\/$/, '');
  if (!/^\/[A-Za-z0-9._/-]+$/.test(dir) || dir.includes('//') || dir.split('/').some(p => p === '.' || p === '..'))
    throw new Error(`SFTP_DIR must be a plain absolute path like /webroots/xxxxxxxx/data (got "${raw}")`);
  return dir;
}

export function createUploader(cfg, log, { keep = () => false, Client = ssh2.Client, tryAgainMs = TRY_AGAIN_MS, callMs = CALL_MS,
  refusedAfterMs = REFUSED_AFTER_MS, refusedTryMs = REFUSED_TRY_MS } = {}) {
  for (const k of ['SFTP_HOST', 'SFTP_USER', 'SFTP_PASS', 'SFTP_DIR', 'SFTP_HOSTKEY'])
    if (!cfg[k]) throw new Error(`--upload needs ${k} in the settings file`);
  const dir = checkDir(cfg.SFTP_DIR);
  const COUNT_DIR = `${dir.slice(0, dir.lastIndexOf('/'))}/count/days`, COUNT_NAME = /^\d{4}-\d\d-\d\d\.txt$/;
  const queue = [];         // [{ op: 'put' | 'rm', name, f }]
  const stats = { ok: 0, failed: 0, removed: 0, reconnects: 0, lastOkAt: null, lastMs: null, connected: false, swept: 0,
    bytes: 0, lastError: null, lastErrorAt: null, refused: null, loginRefused: false, skipped: 0, forgotten: 0,
    writesRefused: null, writesRefusedSince: null, writeRefusedAt: null };
  // Writes one.com refused in a row with none through between, and since when; refusedOne: the first file of that
  // row, refusedSeveral: files of two names or more are in it (so not one odd file alone, which keeps its 3 tries);
  // holdUntil: while write after write is refused, when the next file is tried (work() does nothing before it).
  let refusedRun = 0, refusedFrom = null, refusedOne = null, refusedSeveral = false, holdUntil = 0, holdTimer = null;
  // Nothing is tried for ms; then the work goes on.
  function hold(ms) {
    if (closing) return;
    holdUntil = Date.now() + ms;
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => { holdTimer = null; holdUntil = 0; work(); }, ms);
  }
  // busyOn: the connection a work loop runs on (until 2026-11-24 a flag that broken() cleared while the old loop still
  // waited in a call, so after the reconnect two loops sent the same files; the hang review, finding 2).
  let client = null, sftp = null, busyOn = null, closing = false, tries = 0, sweepTimer = null, retryTimer = null, sweepAgain = null;
  let sending = null;               // the job being sent now
  const again = new Map();          // name -> timer: a refused file waiting for its next try
  // What is on one.com: kind -> its files uploaded and not let go of yet, [{ name, n (the time in its name) }], oldest
  // first (a file tried again can arrive after a newer one). Live files are not kept here (they are never named).
  const onSite = new Map();
  const madeOf = name => Number(/-(\d+)\.json$/.exec(name)?.[1] ?? 0);
  // The file of a kind left on one.com by the run before, named by this run's live files until it has put one of its own
  // there (2026-12-05, the rest of Codex's point 4: the sweep kept that file, but a page opened after a restart while
  // Trafikverket's station question failed was told of no stations file at all). Only the kinds an old file is right
  // for (kind -> named while no older than this): the stations (they change a few times a year) and the day's overview
  // (the counts of quarters that are past; while its day is still Rewind's). Never what tells of trains now: passings,
  // planned routes, disruptions, today's cancelled trains and arrivals, the cards, boards and days with their changes
  // and index, the station messages: a page opened then has none of those until this run has made them, as before.
  // Known from the sweep's listing of the folder (the first a minute after the start), so not in the first minute.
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

  const ask = s => (fn, ...a) => limited(callOn(s, fn, ...a), callMs, fn);
  // Calls on one kept connection; no answer in time breaks that connection (the work loop then stops, the job waits).
  const on = s => (fn, ...a) => ask(s)(fn, ...a).catch(e => { if (e.noAnswer && s && sftp === s) broken(e); throw e; });
  const call = (fn, ...a) => on(sftp)(fn, ...a);
  let blockedUntil = 0;   // breakFor(): a pretend outage (the live test)

  function connect() {
    retryTimer = null;
    if (closing) return;
    if (Date.now() < blockedUntil) { retryTimer = setTimeout(connect, blockedUntil - Date.now()); return; }
    const c = new Client();
    client = c;
    // Only this connection's own events count: an old one closing late must not break the one opened after it.
    const brokenIf = e => { if (client === c) broken(e); };
    c.on('ready', () => {
      // Opening the file channel after the login has a limit too (readyTimeout covers only the login; the hang review,
      // finding 1: one.com letting us in and never opening it would have held the uploads like a silent write).
      const t = setTimeout(() => brokenIf(noAnswer('sftp', callMs)), callMs);
      c.sftp(async (e, s) => {
      clearTimeout(t);
      if (client !== c) return;
      if (e) return broken(e);
      let why;
      try { why = await folderProblem(ask(s), dir); } catch (err) { return brokenIf(err); }
      if (client !== c) return;
      if (why) return refuse(c, why);
      try { await putHtaccess(ask(s)); } catch (err) { return brokenIf(err); }
      if (client !== c) return;
      sftp = s;
      if (tries || stats.refused) log(`upload: connected${tries ? ` again after ${tries} tries` : ''}; ${dir} is Spårat's folder`);
      tries = 0; stats.connected = true; stats.refused = null; stats.loginRefused = false;
      work();
      });
    });
    c.on('error', brokenIf);
    c.on('close', () => brokenIf(new Error('connection closed')));
    c.connect({
      host: cfg.SFTP_HOST, port: Number(cfg.SFTP_PORT ?? 22), username: cfg.SFTP_USER, password: cfg.SFTP_PASS,
      readyTimeout: 20000, keepaliveInterval: 15000, keepaliveCountMax: 3,
      hostVerifier: verifier(cfg),
    });
  }
  async function putHtaccess(q) {
    const p = `${dir}/.htaccess`;
    try {
      const st = await q('lstat', p);
      if (!st.isFile()) throw new Error(`${p} is not a plain file: not written`);
      const now = await q('readFile', p);
      if (Buffer.compare(now, HTACCESS) === 0) return;
    } catch (e) { if (!gone(e)) throw e; }
    await q('writeFile', p, HTACCESS);
  }
  // The folder isn't Spårat's: nothing is written; look again in 10 minutes (a fix needs no restart).
  function refuse(c, why) {
    if (stats.refused !== why) log(`upload: REFUSED, nothing is written: ${why}. Looking again in 10 minutes.`);
    stats.refused = why; stats.lastError = why; stats.lastErrorAt = Date.now(); stats.connected = false;
    client = null; sftp = null;
    try { c.end(); } catch { /* already gone */ }
    if (!closing) retryTimer = setTimeout(connect, REFUSED_WAIT);
  }
  function broken(e) {
    if (closing || !client) return;
    const c = client;
    client = null; sftp = null; stats.connected = false;
    try { c.end(); if (e?.noAnswer) c.destroy?.(); } catch { /* already gone */ }   // a silent line: drop it at once
    // A refused login (a changed password) is tried every 10 minutes, not every 30 s (one.com may block the address
    // for many failed logins: not known; the hang review, finding 8), and said plainly.
    const login = e?.level === 'client-authentication';
    const wait = login ? REFUSED_WAIT : WAITS[Math.min(tries, WAITS.length - 1)];
    stats.lastError = login ? `one.com refused the login (SFTP_USER / SFTP_PASS wrong or changed?): ${e.message}` : String(e?.message ?? e);
    stats.lastErrorAt = Date.now(); stats.loginRefused = login;
    if (login || tries === 0 || tries % 10 === 0) log(`upload: ${stats.lastError}; connecting again in ${wait / 1000} s`);
    tries++; stats.reconnects++;
    retryTimer = setTimeout(connect, wait);
  }

  const done = job => { const i = queue.indexOf(job); if (i >= 0) queue.splice(i, 1); };

  // A temporary file is made only where no file of that name exists ('wx'); one left by a crash is removed first.
  async function putTmp(q, mine, tmp, data) {
    try { await q('writeFile', tmp, data, { flag: 'wx' }); }
    catch (e) {
      if (!mine()) throw e;
      await q('unlink', tmp).catch(u => { if (!gone(u)) throw u; });
      await q('writeFile', tmp, data, { flag: 'wx' });
    }
  }

  // One loop per connection, on that connection only: it stops when the connection is no longer the kept one.
  async function work() {
    const s = sftp;
    if (!s || busyOn === s) return;
    if (Date.now() < holdUntil) return;   // write after write refused: the next try has its own timer (hold() above)
    busyOn = s;
    const q = on(s), mine = () => sftp === s;
    while (queue.length && mine()) {
      // Every write refused: only the newest live file is tried. The waiting list is left as it is, as while offline
      // (the shelf forgets a waiting file when it lets go of it; order() would take the older ones out here, and each
      // would come back as a delete of a file that never arrived: a list growing for as long as it lasts).
      const trying = stats.writesRefusedSince !== null;
      if (queue.length > 1 && !trying) {
        const { jobs, skipped } = order(queue);
        queue.splice(0, queue.length, ...jobs);
        if (skipped) { stats.skipped += skipped; if (skipped >= 10) log(`upload: ${skipped} waiting files out of date, not sent`); }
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
      const t = Date.now();
      sending = job;
      try {
        if (job.op === 'put') {
          const tmp = `${dir}/${job.name}.tmp`;
          await putTmp(q, mine, tmp, job.f.gz);   // packed: one.com hands it out as it is (data.htaccess)
          if (!mine()) break;                     // the connection changed meanwhile: the job waits for the new loop
          await q('rename', tmp, `${dir}/${job.name}`);
          stats.ok++; stats.lastOkAt = Date.now(); stats.lastMs = Date.now() - t; stats.bytes += job.f.gz.length;
          arrived(job.f.kind, job.name);
          if (stats.writesRefusedSince !== null) log(`upload: one.com takes writes again (refused since ${new Date(stats.writesRefusedSince).toLocaleTimeString('sv-SE')}); sending what waits`);
          refusedRun = 0; refusedFrom = null; refusedOne = null; refusedSeveral = false; holdUntil = 0; stats.writesRefused = null; stats.writesRefusedSince = null;
        } else {
          await q('unlink', `${dir}/${job.name}`).catch(e => { if (!gone(e)) throw e; });   // already gone: fine
          stats.removed++;
          left(job.name);
        }
        done(job);
      } catch (e) {
        stats.failed++; stats.lastError = e.message; stats.lastErrorAt = Date.now();
        if (!mine()) break;                // the connection broke: the job waits for the next one
        if (job.op === 'put') {
          // one.com answered the write with a refusal. Every write, for a while: the state of its own (REFUSED_MIN above).
          const now = Date.now();
          refusedRun++; refusedFrom ??= now; stats.writeRefusedAt = now;
          const first = !refusedSeveral;
          if (refusedRun === 1) refusedOne = job.name; else if (job.name !== refusedOne) refusedSeveral = true;
          if (stats.writesRefused === null && refusedRun >= REFUSED_MIN && now - refusedFrom >= refusedAfterMs && !closing) {
            stats.writesRefusedSince = refusedFrom;
            log(`upload: one.com has refused every write for ${Math.round((now - refusedFrom) / 1000)} s (${refusedRun} in a row, the last: ${e.message}): its web space may be full. ` +
              `The files that wait are kept, none is given up for it, and the fetcher does not restart: one file is tried every ${refusedTryMs / 1000} s until writes work again.`);
          }
          if (stats.writesRefusedSince !== null) {
            stats.writesRefused = String(e.message || 'no reason given').slice(0, 200);
            // The file stays in the list (the shelf forgets it when it lets go of it); the next try in a while.
            hold(refusedTryMs);
            break;
          }
          // Not that state yet, but file after file is refused (its first minute): this refusal is no try and the file
          // stays in the list, so nothing is given up before the state is known. One file at a time meanwhile.
          if (refusedSeveral && !closing) {
            if (first) log(`upload: put ${job.name}: ${e.message}; the second file refused in a row, none through between: these wait (not counted as tries, not given up), one file is tried every ${tryAgainMs / 1000} s`);
            hold(tryAgainMs);
            break;
          }
        }
        done(job);                          // a job the server refuses is tried a few times, not forever
        job.tries = (job.tries ?? 1) + 1;
        if (job.op === 'put' && job.tries <= TRIES && !closing) {
          log(`upload: put ${job.name}: ${e.message}; trying again in ${tryAgainMs / 1000} s`);
          again.set(job.name, setTimeout(() => { again.delete(job.name); queue.push(job); work(); }, tryAgainMs));
        } else log(`upload: ${job.op} ${job.name}: ${e.message}${job.op === 'put' ? `; given up after ${TRIES} tries` : ''}`);
      } finally { if (sending === job) sending = null; }
    }
    if (busyOn === s) busyOn = null;
  }

  // Our files in the folder that nobody needs any more: older than 5 minutes and not kept by the shelf. A history file
  // stays until its keep time (a day after its slot; src/live-file.js historyUntil) even when this run's shelf never had
  // it: one made by an earlier run (a restart) is still in the last day (2026-11-22).
  // The newest file of a kind stays while this run has none of that kind on one.com (2026-12-05, v1 review, Codex's
  // point 4: a start while Trafikverket's station question failed had no stations file, and the first sweep deleted the
  // one the run before had left, a minute after the start). It goes at the first sweep after this run's own file of
  // that kind is up. Not live files (a page works their names out from the clock) and not history files (above). At
  // most one file per kind stays so. Of two kinds it is named too (NAMED_FROM_BEFORE above), of the others only kept.
  const kindOf = name => name.replace(/-\d+\.json$/, '');
  async function sweep() {
    if (!sftp) return;
    if (stats.writesRefusedSince !== null) return;   // every write refused: the deletes wait too, so none is listed twice
    // (the connection busy with an upload: again in 5 s, not at the next 10 minutes; the first sweep at 60 s fell in the
    // start's burst nearly always: the code review of 2026-11-28, finding 4)
    if (busyOn === sftp) { if (!sweepAgain && !closing) sweepAgain = setTimeout(() => { sweepAgain = null; sweep(); }, 5000); return; }
    try {
      const list = await call('readdir', dir);
      const now = Date.now();
      const lastOf = new Map();   // kind -> the newest file in the folder, of the kinds this run has nothing of there
      for (const { filename } of list) {
        if (!NAME.test(filename)) continue;
        const kind = kindOf(filename);
        if (kind === 'live' || kind === 'history' || onSite.has(kind)) continue;
        if (!lastOf.has(kind) || madeOf(filename) > madeOf(lastOf.get(kind))) lastOf.set(kind, filename);
      }
      // (as the folder is now: one that is gone, or too old by now, is no longer named)
      fromBefore.clear();
      for (const [kind, filename] of lastOf) if (now - madeOf(filename) <= (NAMED_FROM_BEFORE[kind] ?? -1)) fromBefore.set(kind, filename);
      for (const { filename } of list) {
        if (!NAME.test(filename) && !TMP.test(filename)) continue;
        if (keep(filename)) continue;
        if (lastOf.get(kindOf(filename)) === filename) continue;
        const n = Number(/-(\d+)\.json/.exec(filename)?.[1] ?? 0);
        const made = filename.startsWith('live-') ? n * 5000 : filename.startsWith('history-') ? n * HISTORY_MS : n;
        if (now - made < 5 * 60000) continue;
        if (filename.startsWith('history-') && NAME.test(filename) && now <= historyUntil(made)) continue;
        queue.push({ op: 'rm', name: filename }); stats.swept++;
      }
      work();
    } catch (e) { log(`upload: sweep: ${e.message}`); }
  }
  sweepTimer = setInterval(sweep, 10 * 60000);
  const firstSweep = setTimeout(sweep, 60000);

  // Only names the fetcher makes; anything else is a mistake and is refused (logged once per name).
  const said = new Set();
  const ours = (op, name, tmpToo) => {
    if (NAME.test(name) || (tmpToo && TMP.test(name))) return true;
    if (!said.has(name)) { said.add(name); log(`upload: refused to ${op} "${name}": not a name the fetcher makes`); }
    return false;
  };

  connect();
  return {
    add(name, f) { if (ours('write', name)) { queue.push({ op: 'put', name, f }); work(); } },
    // Let go of by the shelf: a file still waiting to be sent (or to be tried again) is forgotten, nothing to delete;
    // one being sent right now, or already sent, is deleted.
    remove(name) {
      if (!ours('delete', name, true)) return;
      left(name);   // no longer named (its delete may still wait)
      const i = queue.findIndex(q => q.op === 'put' && q.name === name);
      if (i >= 0 && queue[i] !== sending) { queue.splice(i, 1); stats.forgotten++; return; }
      if (again.has(name)) { clearTimeout(again.get(name)); again.delete(name); stats.forgotten++; return; }
      queue.push({ op: 'rm', name }); work();
    },
    stats: () => ({ ...stats, waiting: queue.length }),
    // kind -> the newest file of that kind on one.com, for the live file (fetcher/main.mjs liveTick): this run's own,
    // and of a kind it has none of there yet, the one from the run before (stations, the day's overview: fromBefore).
    names: () => Object.fromEntries([...[...fromBefore].filter(([kind]) => !onSite.has(kind)), ...[...onSite].map(([kind, l]) => [kind, l[l.length - 1].name])]),
    sweep,
    // The viewer count's day files (count/i.php writes them; fetcher/viewers.mjs counts; 2026-11-23): only reading,
    // only that folder beside Spårat's data folder (<site>/count/days), only names like 2026-11-23.txt.
    async listCount() {
      if (!sftp) throw new Error('not connected to one.com');
      try { return (await call('readdir', COUNT_DIR)).map(e => e.filename).filter(n => COUNT_NAME.test(n)); } catch (e) { if (e.code === 2) return []; throw e; }
    },
    readCount(name, offset = 0) {
      if (!COUNT_NAME.test(name)) return Promise.reject(new Error(`not a count file: ${name}`));
      if (!sftp) return Promise.reject(new Error('not connected to one.com'));
      const on = sftp;
      return new Promise((res, rej) => {
        const parts = [];
        const s = on.createReadStream(`${COUNT_DIR}/${name}`, { start: offset });
        let t;   // a read one.com stops answering (nothing for callMs): the same as a call with no answer
        const arm = () => { clearTimeout(t); t = setTimeout(() => {
          const e = noAnswer('read', callMs);
          try { s.destroy?.(); } catch { /* gone */ }
          if (sftp === on) broken(e);
          rej(e);
        }, callMs); };
        arm();
        s.on('data', c => { parts.push(c); arm(); });
        s.on('end', () => { clearTimeout(t); res(Buffer.concat(parts).toString('utf8')); });
        s.on('error', e => { clearTimeout(t); if (e.code === 2) res(''); else rej(e); });
      });
    },
    // The live test (main.mjs --test-breaks): drop the connection and refuse to connect for ms, like a lost internet.
    breakFor(ms) { blockedUntil = Date.now() + ms; if (client) broken(new Error('test break')); },
    close() {
      closing = true;
      clearInterval(sweepTimer); clearTimeout(retryTimer); clearTimeout(firstSweep); clearTimeout(sweepAgain); clearTimeout(holdTimer);
      for (const t of again.values()) clearTimeout(t);
      return new Promise(res => { if (!client) return res(); client.once('close', res); client.end(); setTimeout(res, 3000); });
    },
  };
}
