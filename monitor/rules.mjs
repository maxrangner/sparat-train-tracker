import { summaryHtml } from './summary-mail.mjs';

// When the monitor mails Max (Max, 2026-11-16: "Mostly errors so I can act", plus a daily summary). A pure function of
// the minute rows (monitor/main.mjs makes them), so tools/monitor-check.mjs can feed made-up timelines.
//
// A row (one a minute; times in ms, ages in s):
//   t, day ('2026-11-16'), hour, minute (local time)
//   up (the fetcher answered this minute), upFor (s since the fetcher started), restarts (new fetcher processes seen)
//   asks, refused (Trafikverket "too many requests"), trvFailed, bytesIn, streamsOpened, feeds ('stream/stream')
//   uploads (uploading at all), upOk, upFailed, reconnects, bytesOut, upAgo (s since the last good upload, null: none)
//   reportAge (s since the newest position report, null: none yet), trains
//   historyMissing, historyQuarters (Rewind: of the last day's quarters of an hour, how many have no history file, as
//          the fetcher counts them, fetcher/history.mjs status; null: not told, a fetcher before 2026-12-05 or not up)
//   tapsAgo (s since the fetcher's timetable was last known good: an answer of its changes stream or a day loaded,
//          fetcher/timetable.mjs stats goodAgo; null: not told, a fetcher before 2026-12-05, not up, or none loaded yet)
//   one: { status: 200 | 404 | 429 | 'error' | 'off' (not set), age (s, null: no file found),
//          bad (only with 200: why what came is not the live file, liveFileProblem below) }
//   offline (the monitor couldn't reach the internet: its read of the site's data failed with no answer at all)
//   writeCap (the fetcher reached its daily write cap: since when, fetcher/upload.mjs; null: not)
//   guard: { state: 'open' | 'shut', writesHigh, writesMonth, why, writesWhy, at, okAt, error } (the cost guard, read from
//          MONITOR_GUARD_URL; okAt: when it last read R2's counts; error: its last run's error's kind) or { failed: true }
//          (not read: no answer, not its form; since 2026-12-08) or null (not set, or the internet out)
//   page: { status: 200 | another | 'error' | 'off', bad: 'paused' | 'not the map page' } (the page itself, spårat.app;
//          since 2026-12-08)
//   countError, countAgo (the viewer count: the fetcher's last read's error, s since it last read well, null: never;
//          since 2026-12-08)
//   sizes { kind: gzip bytes }, memMB, cpuPct
// The home internet counts as out only when both ways out fail: the monitor gets no answer at all from the site AND the
// running fetcher can't reach Trafikverket either (failed questions, or its streams not live: a dead stream is noticed
// within a minute). The site alone not answering is the site's trouble, judged by the other rules ("the website does not
// answer"; "uploads failing" when R2's upload side is out too).
export function isOffline(r) {
  return r.one?.status === 'error' && r.up && (r.trvFailed > 0 || r.feeds !== 'stream/stream');
}
// The website not answering the monitor's read (2026-12-04, v1 review r7-1, Max: all ticked): the site (Cloudflare and R2;
// one.com until the move) answered neither 200 nor 404 (500/503/403: a host fault, a suspended account, a rule wrong,
// the site paused or shut by the cost guard),
// or nothing at all ('error': a certificate expired, the name not found) while the internet works (the fetcher answers
// and reaches Trafikverket, so not offline). Uploads go to R2 another way (its S3 address with a key) and may still work, so
// no other rule saw it. "Too many requests" (429) has its own rule; 'off' is no address set.
const siteDown = x => x.one?.status === 'error' ? x.up && !isOffline(x)
  : typeof x.one?.status === 'number' && ![200, 404, 429].includes(x.one.status);

// The website answering 200, "found", with something that is not the map's data (2026-12-05, the rest of Codex's
// point 1 in the v1 review; decisions C16: the monitor asked for the newest live file's headers only, so an error
// page sent as "found", an empty file or files sent in a form that can't be unpacked said nothing). monitor/main.mjs
// now reads the file, once a minute as before, and this says why what came is not the live file of that name (its
// 5-second slot, src/live-file.js liveName), or null when it is. In the row as one.bad; mailed by 'site-unreadable'.
export function liveFileProblem(body, slot) {
  if (typeof body !== 'string' || !body.trim()) return 'empty';
  if (body.length > 20e6) return 'far too big';
  let f;
  try { f = JSON.parse(body); } catch { return 'not JSON'; }
  if (!f || typeof f !== 'object' || f.kind !== 'live' || !Array.isArray(f.trains) || typeof f.t !== 'number') return 'not a live file';
  if (Math.floor(f.t / 5000) !== slot) return 'the time inside it does not match its name';
  return null;
}

export const LIMITS = {
  quietMs: 30 * 60000,     // at most one mail per problem in this time
  downRows: 2,             // the fetcher not answering for 2 minutes
  crashes: 3, crashRows: 15,   // 3 restarts within 15 minutes
  asksPerMin: 20, asksRows: 2, // more than 20 questions a minute, 2 minutes running (normal: 2-4; a start ~10)
  uploadS: 120,            // no good upload for 2 minutes
  fileS: 60,               // the newest file on the site older than 60 s
  siteRows: 3,             // the website answering neither 200 nor 404, 3 minutes running
  reportS: 600, dayFrom: 6, dayTo: 23,   // no new train report for 10 minutes, 06:00-23:00
  tapsS: 600,              // the timetable not heard of for 10 minutes (day and night)
  offlineRows: 3,          // an internet loss is mailed (afterwards) from 3 minutes
  settleRows: 3,           // after an internet loss, the network rules wait 3 minutes (streams come back after ~1)
  clearRows: 10,           // "too many requests" counts as over after 10 quiet minutes
  clockS: 30, clockRows: 3, // the Linux PC's clock more than 30 s off the site's, 3 minutes running (over: within 10 s)
  guardRows: 15,           // the cost guard not read, or saying its last run failed, 15 minutes running (3 of its runs)
  guardStaleMs: 20 * 60000, // ... or its counts last read more than 20 minutes ago (4 runs)
  countS: 3600,            // the viewer count not read for an hour
};
// The cost guard blind (2026-12-08, the review of the move: a guard whose every run failed looked healthy): this minute
// not read, or its last run failed, or it has never read R2's counts; or its counts are older than guardStaleMs.
const guardBlindNow = x => Boolean(x.guard?.failed || x.guard?.error || x.guard?.okAt === null);
const guardStale = x => typeof x.guard?.okAt === 'number' && x.t - x.guard.okAt > LIMITS.guardStaleMs;
// The page itself not there as the map (2026-12-08): not answering 200 with the map; not while the guard has shut the
// doors and the page shows "paused" (the guard's own mail says it).
const pageDown = x => Boolean(x.page) && x.page.status !== 'off' && !(x.page.status === 200 && !x.page.bad)
  && !(x.page.bad === 'paused' && x.guard?.state === 'shut');

const hm = t => new Date(t).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Stockholm' });
const span = (a, b) => `${hm(a)}–${hm(b)}`;
const mins = ms => Math.max(1, Math.round(ms / 60000));
const LOOK = {
  fetcher: 'On the Linux PC: systemctl status sparat-fetcher, and journalctl -u sparat-fetcher --since "30 min ago"',
  network: 'Check the home internet; then journalctl -u sparat-fetcher --since "30 min ago"',
};

// The problems: key -> [test(row, history) true while it is a problem, test true when it is over, subject, what to do].
// A problem judged from what the fetcher tells (uploads, the file on the site, reports) is over only while the fetcher
// answers (until 2026-11-22 a fetcher that stopped answering closed it with an "OK again": the code review of
// 2026-11-21, finding 5; "the fetcher is not running" has its own mail).
// history = the rows so far, newest last. "net" problems are not judged while the internet is out or just back.
const PROBLEMS = {
  'fetcher-down': { net: false,
    on: (r, h) => h.slice(-LIMITS.downRows).length === LIMITS.downRows && h.slice(-LIMITS.downRows).every(x => !x.up),
    off: r => r.up,
    subject: 'the fetcher is not running', ok: 'the fetcher runs',
    look: LOOK.fetcher + '. If it says "start request repeated too quickly" (it crashed at 5 starts in 10 minutes and Linux stopped trying): tell Claude with the journal\'s last lines; once fixed, sudo systemctl reset-failed sparat-fetcher, then sudo systemctl start sparat-fetcher' },
  'crash-loop': { net: false,
    on: (r, h) => h.slice(-LIMITS.crashRows).reduce((n, x) => n + x.restarts, 0) >= LIMITS.crashes,
    off: (r, h) => h.slice(-LIMITS.crashRows).every(x => !x.restarts),
    subject: 'the fetcher keeps restarting', ok: 'the fetcher is stable', look: LOOK.fetcher },
  'trv-refused': { net: true,
    on: r => r.up && r.refused > 0,
    off: (r, h) => h.slice(-LIMITS.clearRows).every(x => !x.refused),
    subject: 'Trafikverket answers "too many requests"', ok: 'Trafikverket answers normally', look: 'The fetcher waits and tries again by itself. If it goes on: ' + LOOK.fetcher },
  'asking-too-much': { net: true,
    on: (r, h) => h.slice(-LIMITS.asksRows).length === LIMITS.asksRows && h.slice(-LIMITS.asksRows).every(x => x.up && x.asks > LIMITS.asksPerMin),
    off: (r, h) => h.slice(-5).every(x => x.asks <= LIMITS.asksPerMin),
    subject: 'the fetcher asks Trafikverket far more than normal', ok: 'the fetcher asks Trafikverket normally', look: 'Something may be looping (normal is 2-4 questions a minute). ' + LOOK.fetcher + '; stopping it: sudo systemctl stop sparat-fetcher' },
  'uploads-failing': { net: true,
    // (not while the fetcher says R2 refuses every write, nor at its write cap: those have their own mails)
    on: r => r.up && r.uploads && !r.writesRefused && !r.writeCap && (r.upAgo === null ? r.upFor >= LIMITS.uploadS : r.upAgo >= LIMITS.uploadS),
    off: r => r.up && (!r.uploads || (r.upAgo !== null && r.upAgo < 30)),
    subject: 'uploads to R2 are failing', ok: 'uploads to R2 work', look: 'The fetcher\'s error above says what (R2 not answering, the keys refused). ' + LOOK.network },
  // The fetcher reaches R2 and every write is refused, for a minute or more (2026-12-05, v1 review r7-9, then at
  // one.com: its web space full; fetcher/upload.mjs writesRefused, the row's writesRefused: R2's answer).
  // Until then the fetcher restarted itself every 10 minutes for as long as it lasted, and the only mail said
  // "uploads are failing". It no longer restarts for this; it tries one file a minute and goes on when writes work.
  'writes-refused': { net: true,
    on: r => r.up && r.uploads && Boolean(r.writesRefused),
    off: r => r.up && (!r.uploads || !r.writesRefused),
    subject: 'R2 refuses every write', ok: 'R2 takes writes again',
    look: 'Tell Claude, with this mail (R2\'s answer is above). Nothing to do on the Linux PC: the fetcher does not restart for this, tries one file a minute, and goes on by itself when writes work again.' },
  // The fetcher's write cap (cost guard 4, docs/cloudflare-move.md; fetcher/upload.mjs WRITE_CAP, the row's writeCap:
  // since when): far more writes than normal in a Swedish day, so nothing more is written until midnight.
  'write-cap': { net: false,
    on: r => r.up && r.uploads && Boolean(r.writeCap),
    off: r => r.up && (!r.uploads || !r.writeCap),
    subject: 'the fetcher reached its daily write cap', ok: 'the fetcher writes again',
    look: 'Nothing more reaches the site until midnight: viewers see "live data paused". Something wrote far more than normal: tell Claude, with this mail. ' + LOOK.fetcher },
  // The cost guard (guard/worker.mjs, cost guard 1; the row's guard, read from its address once a minute): it shut the
  // site's doors (too many reads: Cloudflare blocks every request to the page and the data), or it marks "writes high".
  // (mailed at once even within 30 minutes of the last such mail: a shutting again soon after an opening, at night, waited
  // up to 30 minutes; 2026-12-08)
  'guard-shut': { net: true, quietMs: 0,
    on: r => r.guard?.state === 'shut',
    off: r => r.guard?.state === 'open',
    subject: 'the cost guard shut the site', ok: 'the site is open again',
    look: 'Viewers are blocked by Cloudflare (so no bill grows). Nothing to do on the Linux PC. Tell Claude, with this mail; the site opens again only by hand (on the Windows PC: node tools/cloudflare.mjs guard open).' },
  'writes-high': { net: true,
    on: r => r.guard?.writesHigh === true,
    off: r => r.guard?.writesHigh === false,
    subject: 'many writes to R2 (the cost guard marks it)', ok: 'writes to R2 are normal again',
    look: 'Nothing is shut (writes come with a key: blocking the addresses would not stop them). Tell Claude, with this mail. ' + LOOK.fetcher },
  // This month's writes past R2's free million, or heading past it at the month's pace (the guard judges it: since
  // 2026-12-09; from 2026-12-08 a mark past 900,000, which a normal month of ~0.97 million reached every month).
  'writes-month': { net: true,
    on: r => r.guard?.writesMonth === true,
    off: r => r.guard?.writesMonth === false,
    subject: 'writes to R2 this month are heading past the free million', ok: 'writes to R2 this month are back under the free million\'s pace',
    look: 'Nothing is shut. R2 writes are free up to a million a month, then 4.50 USD a million (normal running is about 0.97 million a month; a map upload adds more). Tell Claude, with this mail.' },
  // The cost guard blind (guardBlindNow above): it can't shut the site when it should.
  'guard-blind': { net: true,
    on: (r, h) => guardStale(r) || (h.slice(-LIMITS.guardRows).length === LIMITS.guardRows && h.slice(-LIMITS.guardRows).every(guardBlindNow)),
    off: r => Boolean(r.guard) && !r.guard.failed && !r.guard.error && typeof r.guard.okAt === 'number' && r.t - r.guard.okAt < 10 * 60000,
    subject: 'the cost guard is not working', ok: 'the cost guard works again',
    look: 'Nothing to do on the Linux PC. Tell Claude, with this mail; on the Windows PC: node tools/cloudflare.mjs state shows its last error. Until it works, nothing shuts the site if reads run away.' },
  // The page itself (pageDown above), 3 minutes running.
  'page-down': { net: true,
    on: (r, h) => h.slice(-LIMITS.siteRows).length === LIMITS.siteRows && h.slice(-LIMITS.siteRows).every(pageDown),
    off: r => r.page?.status === 200 && !r.page.bad,
    subject: 'the page (spårat.app) does not open', ok: 'the page opens',
    look: 'Open https://spårat.app in a browser. If you paused it (tools/deploy.mjs pause), this is expected until it is resumed. Otherwise tell Claude, with this mail.' },
  // The viewer count not read for an hour (2026-12-08: a wrong key, the count down: no mail, and the morning mail showed
  // the last counts as if new).
  'count-unreadable': { net: true,
    on: r => r.up && Boolean(r.countError) && (r.countAgo === null ? r.upFor >= LIMITS.countS : r.countAgo >= LIMITS.countS),
    off: r => r.up && !r.countError,
    subject: 'the viewer count cannot be read', ok: 'the viewer count is read again',
    look: 'The map itself is not affected. Tell Claude, with this mail (the reason is above).' },
  'site-refused': { net: true,
    on: r => r.one.status === 429,
    off: (r, h) => h.slice(-LIMITS.clearRows).every(x => x.one.status !== 429),
    subject: 'the site answers "too many requests"', ok: 'the site answers normally', look: 'Viewers may be refused too. Nothing to do at home; tell Claude (it is Cloudflare\'s limit).' },
  'site-down': { net: true,
    on: (r, h) => h.slice(-LIMITS.siteRows).length === LIMITS.siteRows && h.slice(-LIMITS.siteRows).every(siteDown),
    off: r => [200, 404].includes(r.one?.status),
    subject: 'the website does not answer', ok: 'the website answers',
    look: 'Open the site in a browser. If you paused it (tools/deploy.mjs pause) or the cost guard shut it (its own mail), this is expected until it opens. Otherwise look at Cloudflare\'s dashboard (the domain spårat.app, R2) and tell Claude.' },
  // The website answers "found" and what comes is not the live file (liveFileProblem above), 3 minutes running. The
  // file's age is not judged by this (it is the name's, and the name was found): 'stale-file' goes on as before.
  'site-unreadable': { net: true,
    on: (r, h) => h.slice(-LIMITS.siteRows).length === LIMITS.siteRows && h.slice(-LIMITS.siteRows).every(x => x.one?.status === 200 && Boolean(x.one.bad)),
    off: r => r.one?.status === 200 && !r.one.bad,
    subject: 'the map\'s data on the site cannot be read', ok: 'the map\'s data on the site can be read',
    look: 'Open the site in a browser: do the trains show and move? Then tell Claude, with this mail (the site may be sending an error page as "found", or the files in a form that cannot be unpacked, or the fetcher uploads a broken file).' },
  'stale-file': { net: true,
    // Two reads running found no file younger than 60 s (a 404 or an old one; a refused or failed read says nothing).
    on: (r, h) => h.slice(-2).length === 2 && h.slice(-2).every(x => x.up && x.upFor >= 180 && [200, 404].includes(x.one.status) && (x.one.age === null || x.one.age > LIMITS.fileS)),
    off: r => r.up && r.one.age !== null && r.one.age <= LIMITS.fileS,
    subject: 'the map\'s data on the site is stale', ok: 'the map\'s data on the site is fresh', look: 'Viewers see "live data paused". ' + LOOK.network },
  // The Linux PC's clock (2026-11-22, TODO 62): a clock 15 minutes fast left the live file empty; slow, the newest
  // reports looked old; every viewer's page sets its clock by the files. r.one.clockOff: seconds ahead of the site's.
  'clock-off': { net: true,
    on: (r, h) => h.slice(-LIMITS.clockRows).length === LIMITS.clockRows && h.slice(-LIMITS.clockRows).every(x => x.one?.clockOff != null && Math.abs(x.one.clockOff) > LIMITS.clockS),
    off: (r, h) => h.slice(-LIMITS.clockRows).every(x => x.one?.clockOff != null && Math.abs(x.one.clockOff) <= 10),
    subject: "the Linux PC's clock is wrong", ok: "the Linux PC's clock is right",
    look: 'On the Linux PC: timedatectl (it should say "System clock synchronized: yes"). If it says no: sudo timedatectl set-ntp true (turns on setting the clock from the internet).' },
  'no-reports': { net: true,
    on: r => r.up && r.upFor >= LIMITS.reportS && r.hour >= LIMITS.dayFrom && r.hour < LIMITS.dayTo && (r.reportAge === null || r.reportAge > LIMITS.reportS),
    off: r => r.up && r.reportAge !== null && r.reportAge <= 120,
    subject: 'no new train positions from Trafikverket', ok: 'train positions arrive', look: 'Trafikverket\'s stream may be down (the fetcher retries every minute). ' + LOOK.fetcher },
  // The timetable stuck (2026-12-05, v1 review, Codex's point 3): the fetcher's timetable has its own stream of changes
  // from Trafikverket, and its status says how long ago it was last known good (the row's tapsAgo). Positions may still
  // come and every file is still made, so no other rule sees it, and until then the monitor dropped that part of the
  // status. 10 minutes, two rows running, as "no new train positions"; day and night (a quiet stream is opened again
  // after 3 minutes and that answer counts). Not told (an older fetcher, no day loaded yet): not judged; a timetable
  // that never loads is told by 'data-late' (its files never made).
  'timetable-stuck': { net: true,
    on: (r, h) => h.slice(-2).length === 2 && h.slice(-2).every(x => x.up && x.tapsAgo != null && x.tapsAgo > LIMITS.tapsS),
    off: r => r.up && r.tapsAgo != null && r.tapsAgo <= 120,
    subject: 'no timetable changes from Trafikverket', ok: 'timetable changes arrive',
    look: 'Trafikverket\'s stream of timetable changes may be down (the fetcher opens it again by itself and, after a long break, loads the days again). ' + LOOK.fetcher },
  // One kind of the map's data no longer made (2026-11-24, the hang review, finding 4): the fetcher's status says which
  // kinds' newest file is older than 3 times its period (fetcher/files.mjs lateKinds). Not in the first 20 minutes.
  'data-late': { net: true,
    on: (r, h) => h.slice(-2).length === 2 && h.slice(-2).every(x => x.up && x.upFor >= 1200 && x.late?.length),
    off: r => r.up && !r.late?.length,
    subject: 'part of the map\'s data stopped updating', ok: 'all of the map\'s data updates', look: 'Viewers see that part as it was (its "as of" time). ' + LOOK.fetcher },
};

// The rules' memory. step(row) takes the next minute and gives the mails to send now.
// context() (optional) gives what the summary needs beyond the rows: { version, versionText, days } (monitor/main.mjs).
export function createRules({ summaryAt = '07:00', context = () => ({}) } = {}) {
  const history = [];
  const open = new Map();        // key -> { since, mailed }
  const lastMail = new Map();    // key -> when its problem mail went
  const sent = [];               // every mail made (for the summary), newest last
  let offlineSince = null, offlineLast = null, settle = 0, summaryDay = null;

  function step(row) {
    history.push(row);
    if (history.length > 1440) history.shift();
    const out = [];
    const mail = m => { const x = { t: row.t, ...m }; out.push(x); sent.push(x); if (sent.length > 500) sent.shift(); };
    const problemMail = (key, p, r, since) => {
      lastMail.set(key, r.t);
      mail({ key, kind: 'problem', subject: p.subject, text: `${/^(R2|one\.com) /.test(p.subject) ? p.subject : p.subject[0].toUpperCase() + p.subject.slice(1)} (since about ${hm(since)}).\n\n${detail(key, r)}\n\nWhat to do: ${p.look}` });
    };

    // The internet: lost from the first offline row; mailed when it is back, if it lasted 3 minutes or more.
    if (row.offline) {
      offlineSince ??= row.t; offlineLast = row.t;
    } else if (offlineSince !== null) {
      const rows = history.filter(x => x.t >= offlineSince && x.t <= offlineLast);
      if (rows.length >= LIMITS.offlineRows) {
        const restarts = rows.reduce((n, x) => n + x.restarts, 0);
        mail({ key: 'offline', kind: 'offline', subject: `the internet was out ${span(offlineSince - 60000, row.t - 60000)} (${rows.length} min)`,
          text: [`From about ${hm(offlineSince - 60000)} to ${hm(row.t - 60000)} the monitor could not reach the internet (${rows.length} minutes).`,
            `During it the fetcher ${rows.every(x => x.up) ? 'kept running' : 'was not running for part of the time'}${restarts ? ` and restarted ${restarts} time(s)` : ''}.`,
            'Viewers saw "live data paused" for that time.',
            'If something is still wrong now that it is back, its own mail follows within a few minutes.'].join('\n') });
      }
      offlineSince = null; offlineLast = null; settle = LIMITS.settleRows;
    }
    const judgeNet = !row.offline && settle === 0;
    if (!row.offline && settle > 0) settle--;

    for (const [key, p] of Object.entries(PROBLEMS)) {
      if (p.net && !judgeNet) continue;
      const o = open.get(key);
      if (!o && p.on(row, history)) {
        const quiet = lastMail.has(key) && row.t - lastMail.get(key) < (p.quietMs ?? LIMITS.quietMs);
        open.set(key, { since: row.t, mailed: !quiet });
        if (!quiet) problemMail(key, p, row, row.t);
      } else if (o && p.off(row, history)) {
        open.delete(key);
        if (o.mailed) mail({ key, kind: 'ok', subject: `OK again: ${p.ok}`,
          text: `Over: ${p.subject} (${span(o.since, row.t)}, ${mins(row.t - o.since)} min).` });
      } else if (o && !o.mailed && row.t - lastMail.get(key) >= (p.quietMs ?? LIMITS.quietMs)) {
        // Came back within the quiet time and still on when it ends: mailed now (until 2026-11-22 never, however long
        // it lasted: the code review of 2026-11-21, finding 1).
        o.mailed = true;
        problemMail(key, p, row, o.since);
      }
    }

    // The daily summary.
    // At or after its time, once a day, within two hours (until 2026-11-22 only at that very minute: a time in the hour
    // the clock goes back mailed twice, one in the hour skipped in March never).
    const [sh, sm] = summaryAt.split(':').map(Number), m = row.hour * 60 + row.minute, due = sh * 60 + sm;
    if (m >= due && m < due + 120 && summaryDay !== row.day) {
      summaryDay = row.day;
      // A summary that can't be made still mails something (until 2026-11-24 the throw ended the monitor, which came
      // back and tried again every minute until 09:00; the hang review, finding 7).
      let s;
      try { s = summary(history.filter(x => x.t > row.t - 24 * 3600000), sent.filter(x => x.t > row.t - 24 * 3600000 && x.kind !== 'summary'), [...open.keys()].map(k => PROBLEMS[k].subject), context()); }
      catch (e) { s = { subject: 'the daily summary could not be made', text: `The daily summary could not be made: ${e.message}\nThe monitor goes on watching; tell Claude.` }; }
      mail({ key: 'summary', kind: 'summary', subject: s.subject, text: s.text, html: s.html });
    }
    return out;
  }

  // Over a restart (2026-11-23; monitor/main.mjs keeps the rows and this snapshot in its folder): the history comes back
  // without judging it (no mails for minutes already judged), and the memory of what was mailed, so the day's summary
  // lists them, a problem still open gets its "OK again", and the summary isn't sent twice.
  function snapshot() {
    return { summaryDay, offlineSince, offlineLast, open: [...open], lastMail: [...lastMail], sent: sent.map(({ html, text, ...m }) => m) };
  }
  function restore(rows, snap) {
    history.length = 0;
    history.push(...rows.slice(-1440));
    if (!snap || typeof snap !== 'object') return;
    const t0 = (rows.at(-1)?.t ?? Date.now()) - 25 * 3600000;
    if (typeof snap.summaryDay === 'string') summaryDay = snap.summaryDay;
    for (const [k, o] of Array.isArray(snap.open) ? snap.open : []) if (PROBLEMS[k] && typeof o?.since === 'number') open.set(k, { since: o.since, mailed: o.mailed === true });
    for (const [k, t] of Array.isArray(snap.lastMail) ? snap.lastMail : []) if (typeof k === 'string' && typeof t === 'number') lastMail.set(k, t);
    for (const m of Array.isArray(snap.sent) ? snap.sent : []) if (m && typeof m.t === 'number' && m.t > t0 && typeof m.subject === 'string') sent.push(m);
    // An internet loss going on at the stop: its mail comes when it is back (the minutes in between count as out).
    if (typeof snap.offlineSince === 'number' && rows.length && rows.at(-1).offline) { offlineSince = snap.offlineSince; offlineLast = snap.offlineLast ?? snap.offlineSince; }
  }

  return { step, open: () => [...open].map(([key, o]) => ({ key, subject: PROBLEMS[key].subject, since: o.since })), sent: () => [...sent], snapshot, restore };
}

function detail(key, r) {
  switch (key) {
    case 'fetcher-down': return 'The fetcher has not answered the monitor for 2 minutes. Linux restarts it after a crash by itself; it has not come back.';
    case 'crash-loop': return 'The fetcher started again 3 or more times in 15 minutes: it is crashing.';
    case 'trv-refused': return `Trafikverket refused ${r.refused} question(s) in the last minute.`;
    case 'asking-too-much': return `${r.asks} questions to Trafikverket in the last minute.`;
    // The error with its time, and whether it came after the last good upload (until 2026-11-24 an hours-old error was
    // quoted as if it were the cause; the hang review, finding 8).
    case 'uploads-failing': {
      const since = r.upAgo === null ? null : r.t - r.upAgo * 1000;
      const fresh = r.upError && (since === null || (r.upErrorAt ?? 0) >= since);
      const why = !r.upError ? ' The fetcher reports no error: it may be stuck (it restarts itself after 10 minutes of this).'
        : fresh ? ` The fetcher's last error (${r.upErrorAt ? hm(r.upErrorAt) : 'time unknown'}): ${r.upError}${/(^|: )Failure$/.test(r.upError) ? '' : ''}`
        : ` No error since the last good upload: it may be stuck (it restarts itself after 10 minutes of this). Its last error, from before (${hm(r.upErrorAt)}): ${r.upError}`;
      return `No file has reached R2 for ${r.upAgo === null ? r.upFor : r.upAgo} s (${r.upFailed} failed, ${r.reconnects} reconnects in the last minute).${why}`;
    }
    case 'writes-refused': return `The fetcher reaches R2, but every file it tries to write is refused${r.writesRefusedSince ? ` (refused since ${hm(r.writesRefusedSince)})` : ''}. R2's answer: "${r.writesRefused}". Nothing new reaches the site: viewers see "live data paused".`;
    // (never: none made since the fetcher started, fetcher/files.mjs lateKinds; its age is the time since the start.
    // 2026-12-05, v1 review, Codex's point 4: such a kind was not told at all)
    // (of the stations and the day's overview the file from before the restart is named again by the new run, fetcher/
    // upload.mjs NAMED_FROM_BEFORE, 2026-12-05: those are not missing for a page opened now, when one was on the site)
    case 'data-late': {
      const never = (r.late ?? []).filter(k => k.never).map(k => k.kind), old = never.filter(k => k === 'stations' || k === 'daysum');
      return `Late: ${(r.late ?? []).map(k => k.never ? `${k.kind} (none made since the fetcher started ${Math.round(k.age / 60)} min ago)`
        : `${k.kind} (newest ${Math.round(k.age / 60)} min old; made every ${k.every >= 60 ? `${Math.round(k.every / 60)} min` : `${k.every} s`})`).join(', ')}. The fetcher's log says why (a question to Trafikverket failing, or the timetable not loading).${
        never.length > old.length ? ` A part with none made since the start is missing for viewers who open the page now${old.length ? ` (not ${old.join(' and ')})` : ''}.` : ''}${
        old.length ? ` Of ${old.join(' and ')}, viewers who open the page now get the last file from before the restart, when there was one.` : ''}`;
    }
    case 'site-refused': return 'The site refused the monitor\'s read of the newest file ("too many requests").';
    case 'write-cap': return `The fetcher has written its cap of writes for today (since ${hm(r.writeCap)}); nothing more is written until midnight (deletes go on). Normal is about 38,000 a day.`;
    case 'guard-shut': return `The cost guard shut the site's doors${r.guard?.why ? `: ${r.guard.why}` : ''}. Every request to the page and the data is blocked by Cloudflare before it reaches R2.`;
    case 'writes-high': return `The cost guard counts many writes to R2${r.guard?.writesWhy || r.guard?.why ? `: ${r.guard.writesWhy || r.guard.why}` : ''}.`;
    case 'writes-month': return `The cost guard counts many writes to R2 this month${r.guard?.writesWhy ? `: ${r.guard.writesWhy}` : ''}.`;
    case 'guard-blind': return r.guard?.failed ? 'The cost guard\'s state (count.spårat.app/guard) could not be read for 15 minutes.'
      : r.guard?.error === 'page' ? 'The cost guard shut the doors, but could not switch on the paused page: visitors see Cloudflare\'s "blocked" page. Its key may lack the right to change URL rules (Transform Rules Edit).'
      : r.guard?.error ? `The cost guard's runs fail (${r.guard.error}: ${({ counts: 'it cannot read R2\'s counts', doors: 'it cannot switch the block rule', state: 'it cannot read its own state' })[r.guard.error.split('-')[0]] ?? 'see tools/cloudflare.mjs state'}).`
      : `The cost guard last read R2's counts ${r.guard?.okAt ? `at ${hm(r.guard.okAt)}` : 'never'}.`;
    case 'page-down': return r.page?.status === 200 ? `The page answers, but ${r.page.bad === 'paused' ? 'shows "paused"' : 'not with the map'}, for ${LIMITS.siteRows} minutes running.`
      : `The page ${r.page?.status === 'error' ? 'gives no answer at all' : `answers with an error (status ${r.page?.status})`}, for ${LIMITS.siteRows} minutes running, while the home internet works.`;
    case 'count-unreadable': return `The fetcher has not read the viewer count ${r.countAgo === null ? 'since it started' : `for ${Math.round(r.countAgo / 60)} min`}: ${r.countError}`;
    case 'site-down': return `${r.one.status === 'error' ? 'The monitor\'s read of the newest file on the site got no answer at all (status: none)'
      : `The site answered the monitor's read of the newest file with an error (status ${r.one.status})`} for ${LIMITS.siteRows} minutes running, while the home internet works. Viewers see "live data paused" or no page at all.`;
    case 'site-unreadable': return `The site answered the monitor's read of the newest file with "found" (status 200), but what came is not the map's data (${r.one.bad}), for ${LIMITS.siteRows} minutes running. Viewers' pages most likely cannot read it either.`;
    case 'stale-file': return r.one.age === null ? 'No recent file is found on the site.' : `The newest file on the site is ${r.one.age} s old.`;
    case 'clock-off': return `The Linux PC's clock is ${Math.abs(r.one.clockOff)} s ${r.one.clockOff > 0 ? 'ahead of' : 'behind'} the site's.`;
    case 'timetable-stuck': return `The fetcher last heard from Trafikverket about the timetable (changed times, tracks, cancellations) ${Math.round(r.tapsAgo / 60)} min ago. Station boards and train cards show what was known then, and say "updated" with that time.`;
    case 'no-reports': return r.reportAge === null ? 'No position report since the fetcher started.' : `The newest position report is ${Math.round(r.reportAge / 60)} min old.`;
    default: return '';
  }
}

const med = a => { const s = a.filter(x => x !== null && x !== undefined).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
const max = a => { const s = a.filter(x => x !== null && x !== undefined); return s.length ? Math.max(...s) : null; };
const sum = (rows, f) => rows.reduce((n, x) => n + (f(x) ?? 0), 0);
const kB = b => b < 1000 ? `${Math.round(b)} B` : `${(b / 1000).toFixed(1)} kB`;
const order = k => { const i = KIND_ORDER.indexOf(k); return i < 0 ? 99 : i; };
const KIND_ORDER = ['live', 'passings', 'passings-add', 'planned', 'planned-add', 'disruptions', 'stats', 'arrivals', 'arrivals-add', 'stations'];
const MB = b => `${(b / 1e6).toFixed(1)} MB`;

// One day's (or the last 24 hours') numbers: for the summary mail and the day file.
export function dayNumbers(rows) {
  const n = rows.length;
  const hist = rows.findLast(x => typeof x.historyMissing === 'number');   // the newest word from the fetcher
  const kinds = [...new Set(rows.flatMap(x => Object.keys(x.sizes ?? {})))].sort((p, q) => order(p) - order(q));   // (a kind not in the list after those that are: review 2026-11-28)
  return {
    from: rows[0]?.t ?? null, to: rows.at(-1)?.t ?? null, minutes: n,
    upPct: n ? Math.round(1000 * rows.filter(x => x.up).length / n) / 10 : null,
    restarts: sum(rows, x => x.restarts), offlineMin: rows.filter(x => x.offline).length,
    asks: sum(rows, x => x.asks), asksMax: max(rows.map(x => x.asks)), refused: sum(rows, x => x.refused), trvFailed: sum(rows, x => x.trvFailed),
    bytesIn: sum(rows, x => x.bytesIn), streamsOpened: sum(rows, x => x.streamsOpened),
    // the same by kind (2026-12-13, TODO 126: 10 Dec took 5 times the normal data and the total couldn't say from where)
    bytesBy: rows.reduce((o, x) => { for (const [k, v] of Object.entries(x.bytesBy ?? {})) o[k] = (o[k] ?? 0) + v; return o; }, {}),
    upOk: sum(rows, x => x.upOk), upFailed: sum(rows, x => x.upFailed), reconnects: sum(rows, x => x.reconnects), bytesOut: sum(rows, x => x.bytesOut),
    fileAgeMed: med(rows.map(x => x.one?.age)), fileAgeMax: max(rows.map(x => x.one?.age)), oneRefused: rows.filter(x => x.one?.status === 429).length,
    fileMissingMin: rows.filter(x => x.one?.status === 404).length,
    // the minutes the website did not answer, as the site-down rule judges a row (2026-12-05, TODO 114 "the daily
    // mail": only the 429 and 404 minutes were counted, so a day with the site down read like any other)
    siteDownMin: rows.filter(x => siteDown(x)).length,
    // ... and the minutes the website answered "found" with something that is not the map's data, as the
    // site-unreadable rule judges a row (2026-12-05: that state was mailed, but not counted in the day)
    siteUnreadableMin: rows.filter(x => x.one?.status === 200 && Boolean(x.one.bad)).length,
    // Rewind's holes (2026-12-05, v1 review r7-10): the quarters of the last day with no history file, as the fetcher
    // said last (it counts the day up to then itself: the fetcher was stopped over the whole of such a quarter)
    historyMissing: hist?.historyMissing ?? null, historyQuarters: hist?.historyQuarters ?? null,
    reportAgeMed: med(rows.map(x => x.reportAge)), reportAgeMax: max(rows.map(x => x.reportAge)),
    trainsMax: max(rows.map(x => x.trains)),
    sizes: Object.fromEntries(kinds.map(k => [k, { med: med(rows.map(x => x.sizes?.[k])), max: max(rows.map(x => x.sizes?.[k])) }])),
    memMax: max(rows.map(x => x.memMB)),
  };
}

// The versions run in the rows (each row says its version since 2026-11-23): [{ ver, from }], oldest first.
export function versionsRun(rows) {
  const out = [];
  for (const r of rows) if (r.ver && out.at(-1)?.ver !== r.ver) out.push({ ver: r.ver, from: r.t });
  return out;
}
const dayTime = t => new Date(t).toLocaleString('sv-SE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Stockholm' });
export function versionLine(rows, ctx = {}) {
  const runs = versionsRun(rows);
  const now = ctx.versionText ?? (runs.at(-1) ? `Spårat ${runs.at(-1).ver}` : null);
  if (!now) return null;
  if (runs.length > 1) return `Version: ${now}; updated ${runs.slice(1).map(r => `to ${r.ver} at ${dayTime(r.from)}`).join(', ')} (from ${runs[0].ver}).`;
  return `Version: ${now}${runs.length ? `, the whole time watched` : ''}.`;
}

// The viewers (fetcher/viewers.mjs, from the release after 0.7.0): the day before the summary and today so far.
export function viewersLine(v, end) {
  if (!v || !v.days?.length) return null;
  const today = end ? new Date(end).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' }) : null;
  const y = v.days.filter(x => x.day < today).at(-1), t = v.days.find(x => x.day === today);
  // "at least": the fetcher stopped counting new ids at its limit for a day, or the count's day was full
  // (fetcher/viewers.mjs atLeast; 2026-12-05, v1 review r7-6: such a day read low without a word).
  const n = x => `${x.atLeast ? 'at least ' : ''}${x.people}`;
  // (the count not read now: the numbers are as of its last good read; 2026-12-08, the review of the move)
  const stale = v.error ? ` (not read since ${v.at ? hm(v.at) : 'the fetcher started'}: ${v.error})` : '';
  return `Viewers: ${y ? `${y.day} ${n(y)} people (app ${y.app}, site ${y.site}), most at once ${y.peak}${y.peakAt ? ` at ${hm(y.peakAt)}` : ''}` : 'none counted yesterday'}${t ? `; today so far ${n(t)}` : ''}${stale}.`;
}

export function summary(rows, mails, openKeys, ctx = {}) {
  const d = dayNumbers(rows);
  const problems = mails.filter(m => m.kind === 'problem' || m.kind === 'offline');
  const fine = !problems.length && !openKeys.length;
  const day = rows.length ? new Date(rows.at(-1).t).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' }) : '';
  const cpus = rows.map(x => x.cpuPct).filter(x => x !== null && x !== undefined);
  const cpuAvg = cpus.length ? (cpus.reduce((n, x) => n + x, 0) / cpus.length).toFixed(1) : null;
  const lines = [
    rows.length < 1380 ? `(The monitor has watched for ${Math.round(rows.length / 60 * 10) / 10} h of the last 24.)` : 'The last 24 hours:',
    versionLine(rows, ctx),
    '',
    `Fetcher: running ${d.upPct} % of the time, ${d.restarts} restart(s)${d.offlineMin ? `; internet out ${d.offlineMin} min in all` : ''}${d.historyMissing ? `; Rewind has no history for ${d.historyMissing} quarter(s) of an hour${d.historyQuarters ? ` of the last ${d.historyQuarters}` : ''}` : ''}.`,
    `Trafikverket: ${d.asks} questions (${(d.asks / Math.max(1, d.minutes)).toFixed(1)} a minute, most ${d.asksMax} in one minute), ${d.streamsOpened} stream(s) opened, ${d.refused} "too many requests", ${d.trvFailed} failed, ${MB(d.bytesIn)} received.`,
    `R2: ${d.upOk} uploads, ${d.upFailed} failed, ${d.reconnects} reconnects, ${MB(d.bytesOut)} sent; the file viewers read was ${d.fileAgeMed ?? '-'} s old in the middle, ${d.fileAgeMax ?? '-'} s at worst when found${d.fileMissingMin ? `, none recent in ${d.fileMissingMin} minute(s)` : ''}${d.siteDownMin ? `, the website did not answer in ${d.siteDownMin} minute(s)` : ''}${d.siteUnreadableMin ? `, the map's data could not be read in ${d.siteUnreadableMin} minute(s)` : ''}${d.oneRefused ? `; "too many requests" ${d.oneRefused} time(s)` : ''}.`,
    `Train positions: the newest report ${d.reportAgeMed ?? '-'} s old in the middle, ${d.reportAgeMax === null ? '-' : d.reportAgeMax < 120 ? d.reportAgeMax + ' s' : Math.round(d.reportAgeMax / 60) + ' min'} at worst; up to ${d.trainsMax ?? '-'} trains at once.`,
    `File sizes (as viewers get them): ${Object.entries(d.sizes).map(([k, s]) => `${k} ${kB(s.med)} (max ${kB(s.max)})`).join(', ')}.`,
    `Fetcher memory: up to ${d.memMax ?? '-'} MB; CPU ${cpuAvg ?? '-'} % on average.`,
    viewersLine(ctx.viewers, rows.at(-1)?.t),
    '',
    problems.length ? `Problems mailed:\n${problems.map(m => `- ${hm(m.t)} ${m.subject}`).join('\n')}` : 'No problems.',
    openKeys.length ? `Still open now: ${openKeys.join(', ')}.` : null,
  ];
  const watchedH = Math.min(24, Math.round(rows.length / 60 * 10) / 10);
  const html = summaryHtml({ rows, mails, openKeys, ctx, d, day, fine, problemsCount: problems.length, watchedH });
  return { subject: `daily summary ${day}: ${fine ? 'all OK' : `${problems.length} problem(s)${openKeys.length ? ', some still open' : ''}`}`, text: lines.filter(x => x !== null).join('\n'), html };
}
