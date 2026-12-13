// Checks the monitor's mail rules (monitor/rules.mjs) on made-up timelines: each must give exactly the expected mails
// and no others. No internet, no key. Run: node tools/monitor-check.mjs [--show] (--show prints every mail made).
import { createRules, isOffline, summary, liveFileProblem, dayNumbers } from '../monitor/rules.mjs';
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createMailer } from '../monitor/mail.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { swedishParts } from '../src/clock.js';
import { lateKinds } from '../fetcher/files.mjs';

const MIN = 60000;
const show = process.argv.includes('--show');
// A Swedish clock string as a moment ('2026-11-17T10:00' is Swedish time, winter; an offset may be given), and the
// rows' day, hour and minute in Swedish time as the monitor makes them (monitor/main.mjs; since 2026-11-22 whatever the
// computer's own zone: this check is also run with TZ=UTC).
const at = s => Date.parse(/[+-]\d\d:\d\d$/.test(s) ? s : `${s}:00+01:00`);
function normal(t, over = {}) {
  const p = swedishParts(t);
  return { t, day: p.day, hour: p.hour, minute: p.minute,
    up: true, upFor: 6 * 3600, restarts: 0, asks: 3, refused: 0, trvFailed: 0, bytesIn: 400000, streamsOpened: 0,
    feeds: 'stream/stream', uploads: true, upOk: 13, upFailed: 0, reconnects: 0, bytesOut: 300000, upAgo: 3,
    reportAge: 4, trains: 120, one: { status: 200, age: 5, clockOff: 0 }, sizes: { live: 4200, passings: 40000 },
    memMB: 90, cpuPct: 0.1, ...over };
}
// A timeline: `minutes` rows from `start`; change(i, row) may alter row i (minutes from the start). restartAt: the
// monitor restarts before that minute (2026-11-23: its rows and the rules' memory come back from its files, here a
// snapshot through JSON as main.mjs writes it).
function run(start, minutes, change = () => {}, opts, restartAt = null) {
  let rules = createRules(opts);
  const mails = [], rows = [];
  let upFor = 6 * 3600;
  for (let i = 0; i < minutes; i++) {
    if (i === restartAt) { const snap = JSON.parse(JSON.stringify(rules.snapshot())); rules = createRules(opts); rules.restore(JSON.parse(JSON.stringify(rows)), snap); }
    const row = normal(at(start) + i * MIN, { upFor });
    change(i, row);
    row.offline = isOffline(row);   // as monitor/main.mjs does
    upFor = row.restarts ? 30 : row.up ? row.upFor + 60 : 0;
    row.upFor = row.up ? (row.restarts ? 30 : row.upFor) : 0;
    rows.push(row);
    for (const m of rules.step(row)) mails.push({ i, ...m });
  }
  return mails;
}

const cases = [
  ['a normal day, 3 hours', run('2026-11-17T10:00', 180), []],
  ['the fetcher killed for 5 minutes', run('2026-11-17T10:00', 60, (i, r) => {
    if (i >= 30 && i < 35) Object.assign(r, { up: false, upAgo: null, one: { status: 200, age: (i - 29) * 60 } });
    if (i === 35) r.restarts = 1;
  }), ['problem fetcher-down', 'ok fetcher-down']],
  ['a crash loop (3 restarts in 4 minutes)', run('2026-11-17T10:00', 60, (i, r) => { if ([20, 22, 24].includes(i)) r.restarts = 1; }),
    ['problem crash-loop', 'ok crash-loop']],
  ['Trafikverket "too many requests" once', run('2026-11-17T10:00', 60, (i, r) => { if (i === 30) r.refused = 2; }),
    ['problem trv-refused', 'ok trv-refused']],
  ['asking too much for 2 minutes', run('2026-11-17T10:00', 60, (i, r) => { if (i === 30 || i === 31) r.asks = 50; }),
    ['problem asking-too-much', 'ok asking-too-much']],
  ['asking a lot for 1 minute only (a start)', run('2026-11-17T10:00', 60, (i, r) => { if (i === 30) r.asks = 25; }), []],
  ['uploads failing for 10 minutes', run('2026-11-17T10:00', 60, (i, r) => {
    if (i >= 30 && i < 40) Object.assign(r, { upOk: 0, upFailed: 3, reconnects: 2, upAgo: (i - 29) * 60, one: { status: 200, age: (i - 29) * 60 + 5 } });
  }), ['problem stale-file', 'problem uploads-failing', 'ok uploads-failing', 'ok stale-file']],
  // Every write refused (2026-12-05, v1 review r7-9, then one.com's web space full; R2 since 2026-12-07): the fetcher
  // reaches R2 and every write is refused (fetcher/upload.mjs writesRefused). Its own mail, once, instead of "uploads are failing"; over when writes work.
  ['R2 refuses every write for 40 minutes', run('2026-11-17T10:00', 90, (i, r) => {
    if (i >= 30 && i < 70) Object.assign(r, { upOk: 0, upFailed: i === 30 ? 20 : 1, upAgo: (i - 29) * 60, upError: 'Failure', upErrorAt: r.t - 20000,
      writesRefused: i === 30 ? null : 'Failure', writesRefusedSince: i === 30 ? null : at('2026-11-17T10:30'), one: { status: 200, age: (i - 29) * 60 + 5 } });
  }), ['problem stale-file', 'problem writes-refused', 'ok writes-refused', 'ok stale-file']],
  ['uploads failing for 1 minute', run('2026-11-17T10:00', 60, (i, r) => {
    if (i === 30) Object.assign(r, { upOk: 0, upFailed: 3, upAgo: 50, one: { status: 200, age: 55 } });
  }), []],
  ['the site "too many requests" once', run('2026-11-17T10:00', 60, (i, r) => { if (i === 30) r.one = { status: 429, age: null }; }),
    ['problem site-refused', 'ok site-refused']],
  // The fetcher's write cap (cost guard 4, 2026-12-07): its own mail, not "uploads are failing"; the file goes stale.
  ['the fetcher at its write cap for 20 minutes', run('2026-11-17T10:00', 60, (i, r) => {
    if (i >= 30 && i < 50) Object.assign(r, { upOk: 0, upAgo: (i - 29) * 60, writeCap: at('2026-11-17T10:30'), one: { status: 200, age: (i - 29) * 60 + 5 } });
  }), ['problem write-cap', 'problem stale-file', 'ok write-cap', 'ok stale-file']],
  // The cost guard (cost guard 1, 2026-12-07): its state read once a minute; a minute it is not read says nothing.
  ['the cost guard shuts the site for 20 minutes (one read missing in between)', run('2026-11-17T10:00', 60, (i, r) => {
    r.guard = i === 40 ? null : { state: i >= 30 && i < 50 ? 'shut' : 'open', writesHigh: false, why: i >= 30 ? 'reads 120000 in the last hour' : '', at: r.t };
  }), ['problem guard-shut', 'ok guard-shut']],
  ['the cost guard marks writes high for 10 minutes', run('2026-11-17T10:00', 60, (i, r) => {
    r.guard = { state: 'open', writesHigh: i >= 30 && i < 40, why: i >= 30 && i < 40 ? 'writes 12000 in the last hour' : '', at: r.t };
  }), ['problem writes-high', 'ok writes-high']],
  ['no cost guard address set: nothing judged', run('2026-11-17T10:00', 30, (i, r) => { r.guard = null; }), []],
  // The review of the move (2026-12-08): the guard blind (not read, its runs failing, its counts old) is mailed; a shutting
  // again soon after an opening is mailed at once; the month's writes; the page itself; the viewer count unread.
  ['the cost guard not readable for 20 minutes', run('2026-11-17T10:00', 70, (i, r) => {
    r.guard = i >= 30 && i < 50 ? { failed: true } : { state: 'open', writesHigh: false, why: '', at: r.t, okAt: r.t - 60000, error: null };
  }), ['problem guard-blind', 'ok guard-blind']],
  ['the cost guard not readable for 10 minutes only: not mailed', run('2026-11-17T10:00', 60, (i, r) => {
    r.guard = i >= 30 && i < 40 ? { failed: true } : { state: 'open', writesHigh: false, why: '', at: r.t, okAt: r.t - 60000, error: null };
  }), []],
  ['the cost guard\'s runs fail (counts) for 20 minutes', run('2026-11-17T10:00', 70, (i, r) => {
    r.guard = { state: 'open', writesHigh: false, why: '', at: r.t, okAt: i >= 30 && i < 50 ? at('2026-11-17T10:29') : r.t - 60000, error: i >= 30 && i < 50 ? 'counts' : null };
  }), ['problem guard-blind', 'ok guard-blind']],
  ['the cost guard shut, open, shut again within 30 minutes (both mailed)', run('2026-11-17T10:00', 70, (i, r) => {
    r.guard = { state: (i >= 20 && i < 25) || (i >= 30 && i < 40) ? 'shut' : 'open', writesHigh: false, why: 'reads', at: r.t, okAt: r.t - 60000, error: null };
  }), ['problem guard-shut', 'ok guard-shut', 'problem guard-shut', 'ok guard-shut']],
  ['the month\'s writes past the guard\'s limit', run('2026-11-17T10:00', 60, (i, r) => {
    r.guard = { state: 'open', writesHigh: false, writesMonth: i >= 30 && i < 40, why: '', writesWhy: 'writes 910000 this month', at: r.t, okAt: r.t - 60000, error: null };
  }), ['problem writes-month', 'ok writes-month']],
  ['the page answers 404 for 10 minutes', run('2026-11-17T10:00', 60, (i, r) => { r.page = { status: i >= 30 && i < 40 ? 404 : 200 }; }),
    ['problem page-down', 'ok page-down']],
  ['the page shows "paused" while the guard has shut: only the guard\'s mail', run('2026-11-17T10:00', 60, (i, r) => {
    r.guard = { state: i >= 30 && i < 40 ? 'shut' : 'open', writesHigh: false, why: 'reads', at: r.t, okAt: r.t - 60000, error: null };
    r.page = i >= 30 && i < 40 ? { status: 200, bad: 'paused' } : { status: 200 };
  }), ['problem guard-shut', 'ok guard-shut']],
  ['no page address: nothing judged', run('2026-11-17T10:00', 30, (i, r) => { r.page = { status: 'off' }; }), []],
  ['the viewer count unread for 90 minutes', run('2026-11-17T10:00', 150, (i, r) => {
    if (i >= 30 && i < 120) Object.assign(r, { countError: 'count.spårat.app answered 403', countAgo: (i - 29) * 60 });
    else Object.assign(r, { countError: null, countAgo: 30 });
  }), ['problem count-unreadable', 'ok count-unreadable']],
  ['the site serves an old file (uploads fine)', run('2026-11-17T10:00', 60, (i, r) => { if (i >= 30 && i < 40) r.one = { status: 200, age: 300 }; }),
    ['problem stale-file', 'ok stale-file']],
  ['no train reports for 15 minutes, daytime', run('2026-11-17T10:00', 60, (i, r) => { if (i >= 30 && i < 45) r.reportAge = (i - 29) * 60; }),
    ['problem no-reports', 'ok no-reports']],
  ['no train reports for 15 minutes, 01:00 (no trains at night)', run('2026-11-17T01:00', 60, (i, r) => { if (i >= 30 && i < 45) r.reportAge = (i - 29) * 60; }), []],
  ['the internet out 7 minutes', run('2026-11-17T10:00', 60, (i, r) => {
    if (i >= 30 && i < 37) Object.assign(r, { upOk: 0, upFailed: 2, upAgo: (i - 29) * 60, reportAge: (i - 29) * 60, trvFailed: 2,
      feeds: 'poll/poll', one: { status: 'error', age: null } });
    if (i === 37) Object.assign(r, { upAgo: 20, reportAge: 70, one: { status: 200, age: 40 } });   // back: catching up
  }), ['offline offline']],
  ['the internet out 2 minutes', run('2026-11-17T10:00', 60, (i, r) => {
    if (i >= 30 && i < 32) Object.assign(r, { upAgo: (i - 29) * 60, trvFailed: 1, feeds: 'poll/poll', one: { status: 'error', age: null } });
  }), []],
  ['the site not answering for 10 minutes, the home internet fine', run('2026-11-17T10:00', 60, (i, r) => {
    if (i >= 30 && i < 40) Object.assign(r, { upOk: 0, upFailed: 3, upAgo: (i - 29) * 60, one: { status: 'error', age: null } });
  }), ['problem uploads-failing', 'problem site-down', 'ok uploads-failing', 'ok site-down']],
  // The v1 review (2026-12-04), r7-1: the website answering neither 200 nor 404 while uploads (SFTP) and Trafikverket
  // work was mailed by nothing.
  ['the website answers 503 for 10 minutes, uploads fine', run('2026-11-17T10:00', 60, (i, r) => {
    if (i >= 30 && i < 40) r.one = { status: 503, age: null };
  }), ['problem site-down', 'ok site-down']],
  ['the website gives no answer for 10 minutes, uploads and Trafikverket fine', run('2026-11-17T10:00', 60, (i, r) => {
    if (i >= 30 && i < 40) r.one = { status: 'error', age: null };
  }), ['problem site-down', 'ok site-down']],
  ['the website answers 500 for 2 minutes only: not mailed', run('2026-11-17T10:00', 60, (i, r) => {
    if (i >= 30 && i < 32) r.one = { status: 500, age: null };
  }), []],
  // The rest of Codex's point 1 (2026-12-05): the website answers 200, "found", with something that is not the map's
  // data (an error page, an empty file, files sent in a form that can't be unpacked). The monitor read only the
  // answer's headers, so nothing saw it; now it reads the file (one.bad: why it can't be read; monitor/main.mjs).
  ['the website answers 200 with something that is not the map\'s data for 10 minutes', run('2026-11-17T10:00', 60, (i, r) => {
    if (i >= 30 && i < 40) r.one = { status: 200, age: 5, clockOff: 0, bad: 'not JSON' };
  }), ['problem site-unreadable', 'ok site-unreadable']],
  ['the website\'s file unreadable for 2 minutes only: not mailed', run('2026-11-17T10:00', 60, (i, r) => {
    if (i >= 30 && i < 32) r.one = { status: 200, age: 5, clockOff: 0, bad: 'empty' };
  }), []],
  ['the fetcher down and its own files gone (no answer), the internet fine', run('2026-11-17T10:00', 60, (i, r) => {
    if (i >= 30 && i < 35) Object.assign(r, { up: false, upAgo: null, one: { status: 'error', age: null } });
    if (i === 35) r.restarts = 1;
  }), ['problem fetcher-down', 'ok fetcher-down']],
  ['the fetcher down twice within 30 minutes (one mail pair only)', run('2026-11-17T10:00', 70, (i, r) => {
    if ((i >= 30 && i < 33) || (i >= 40 && i < 43)) Object.assign(r, { up: false, upAgo: null });
    if (i === 33 || i === 43) r.restarts = 1;
  }), ['problem fetcher-down', 'ok fetcher-down']],
  // The code review of 2026-11-21, finding 1: a problem back within the quiet time and still on when it ends is mailed then.
  ['the fetcher down 3 minutes, then again 40 minutes within the quiet time (mailed when it ends)', run('2026-11-17T10:00', 100, (i, r) => {
    if ((i >= 30 && i < 33) || (i >= 40 && i < 80)) Object.assign(r, { up: false, upAgo: null });
    if (i === 33 || i === 80) r.restarts = 1;
  }), ['problem fetcher-down', 'ok fetcher-down', 'problem fetcher-down', 'ok fetcher-down']],
  // Finding 5: uploads failing, then the fetcher stops answering: no "OK again" until it answers and uploads work.
  ['uploads failing, then the fetcher down 10 minutes (no OK while down)', run('2026-11-17T10:00', 80, (i, r) => {
    if (i >= 30 && i < 50) Object.assign(r, { upOk: 0, upFailed: 3, upAgo: (i - 29) * 60, one: { status: 200, age: (i - 29) * 60 + 5 } });
    if (i >= 40 && i < 50) Object.assign(r, { up: false, upAgo: null });
    if (i === 50) r.restarts = 1;
  }), ['problem stale-file', 'problem uploads-failing', 'problem fetcher-down', 'ok fetcher-down', 'ok uploads-failing', 'ok stale-file']],
  // The summary on the clock-change days, at a time in the hour that repeats (25 Oct) or is skipped (29 Mar): once.
  ['the summary at 02:30 on 25 Oct (the hour comes twice): once', run('2026-10-25T01:00:00+02:00', 240, () => {}, { summaryAt: '02:30' }), ['summary summary']],
  ['the summary at 02:30 on 29 Mar (no such time): once, at 03:00', run('2026-03-29T01:00:00+01:00', 180, () => {}, { summaryAt: '02:30' }), ['summary summary']],
  // The Linux PC's clock (2026-11-22): 2 minutes ahead for 10 minutes; a single odd minute is no mail.
  ["the Linux PC's clock 2 minutes ahead for 10 minutes", run('2026-11-17T10:00', 60, (i, r) => { if (i >= 30 && i < 40) r.one = { ...r.one, clockOff: 120 }; }),
    ['problem clock-off', 'ok clock-off']],
  ["the Linux PC's clock off in one minute only", run('2026-11-17T10:00', 60, (i, r) => { if (i === 30) r.one = { ...r.one, clockOff: -90 }; }), []],
  ['the daily summary at 07:00, a quiet night', run('2026-11-17T05:00', 125), ['summary summary']],
  ['the daily summary after a problem', run('2026-11-17T05:00', 125, (i, r) => { if (i === 30) r.refused = 1; }),
    ['problem trv-refused', 'ok trv-refused', 'summary summary']],
  // Over a restart (2026-11-23): nothing mailed again, nothing lost.
  ['a restart after a problem: no mail again, the summary lists it', run('2026-11-17T05:00', 125, (i, r) => { if (i === 30) r.refused = 1; }, undefined, 60),
    ['problem trv-refused', 'ok trv-refused', 'summary summary']],
  ['a restart after the summary: not sent twice', run('2026-11-17T06:00', 120, () => {}, undefined, 90), ['summary summary']],
  ['a restart while the fetcher is down: its OK comes after', run('2026-11-17T10:00', 60, (i, r) => {
    if (i >= 30 && i < 40) Object.assign(r, { up: false, upAgo: null });
    if (i === 40) r.restarts = 1;
  }, undefined, 35), ['problem fetcher-down', 'ok fetcher-down']],
  ['a restart while the internet is out: one mail when back', run('2026-11-17T10:00', 60, (i, r) => {
    if (i >= 30 && i < 37) Object.assign(r, { upOk: 0, upAgo: (i - 29) * 60, trvFailed: 2, feeds: 'poll/poll', one: { status: 'error', age: null } });
  }, undefined, 33), ['offline offline']],
  // The hang review (2026-11-24). Finding 4: one kind of data frozen for 30 minutes (the fetcher's status says late).
  ['part of the data late for 30 minutes', run('2026-11-17T10:00', 70, (i, r) => {
    if (i >= 30 && i < 60) r.late = [{ kind: 'disruptions', age: 900 + (i - 30) * 60, every: 300 }];
  }), ['problem data-late', 'ok data-late']],
  ['a kind late in the fetcher\'s first 20 minutes: not mailed', run('2026-11-17T10:00', 30, (i, r) => {
    if (i === 5) r.restarts = 1;
    if (i >= 5 && i < 20) r.late = [{ kind: 'stations', age: 99999, every: 86400 }];
  }), []],
  // A kind never made since the fetcher started (2026-12-05, v1 review, Codex's point 4: a restart while Trafikverket's
  // station question fails; fetcher/files.mjs lateKinds says it 20 minutes after the start, with never: true).
  ['a restart, and no stations file made since', run('2026-11-17T10:00', 60, (i, r) => {
    if (i === 5) r.restarts = 1;
    if (i >= 25 && i < 50) r.late = [{ kind: 'stations', age: (i - 5) * 60, every: 86400, never: true }, { kind: 'stats', age: 1500, every: 300 }];
  }), ['problem data-late', 'ok data-late']],
  ['a restart, and no stations file and no number index made since', run('2026-11-17T10:00', 60, (i, r) => {
    if (i === 5) r.restarts = 1;
    if (i >= 25 && i < 50) r.late = [{ kind: 'stations', age: (i - 5) * 60, every: 86400, never: true }, { kind: 'taps-index', age: (i - 5) * 60, every: 600, never: true }];
  }), ['problem data-late', 'ok data-late']],
  // The timetable stuck while positions still come (2026-12-05, v1 review, Codex's point 3): the fetcher's status says
  // how long ago its timetable was last known good (the row's tapsAgo); the monitor dropped it, and nothing was mailed.
  ['the timetable not heard of for 30 minutes, everything else fine', run('2026-11-17T10:00', 80, (i, r) => {
    r.tapsAgo = i >= 30 && i < 60 ? (i - 29) * 60 + 20 : 8;
  }), ['problem timetable-stuck', 'ok timetable-stuck']],
  ['the timetable not heard of for 9 minutes only: not mailed', run('2026-11-17T10:00', 60, (i, r) => {
    r.tapsAgo = i >= 30 && i < 39 ? (i - 29) * 60 + 20 : 8;
  }), []],
  ['the timetable stuck at 02:00 (night): mailed too', run('2026-11-17T02:00', 60, (i, r) => {
    r.tapsAgo = i >= 10 && i < 40 ? (i - 9) * 60 + 20 : 8;
  }), ['problem timetable-stuck', 'ok timetable-stuck']],
  // (a fetcher restarted while it is open: not told until a day is loaded, then over)
  ['the timetable stuck, the fetcher restarted: over when its timetable is loaded again', run('2026-11-17T10:00', 60, (i, r) => {
    r.tapsAgo = i >= 20 && i < 40 ? (i - 19) * 60 + 20 : i >= 40 && i < 43 ? null : 8;
    if (i === 40) r.restarts = 1;
  }), ['problem timetable-stuck', 'ok timetable-stuck']],
  // Finding 8: a stall like 2026-11-24's (no error since the last good upload) said as such, not an old error.
  ['uploads stalled with an old error', run('2026-11-17T10:00', 40, (i, r) => {
    r.upError = 'No response from server'; r.upErrorAt = at('2026-11-17T08:00');
    if (i >= 20 && i < 30) Object.assign(r, { upOk: 0, upAgo: (i - 19) * 60, one: { status: 200, age: (i - 19) * 60 + 5 } });
  }), ['problem stale-file', 'problem uploads-failing', 'ok uploads-failing', 'ok stale-file']],
];

let bad = 0;
for (const [name, mails, want] of cases) {
  const got = mails.map(m => `${m.kind} ${m.key}`);
  const ok = JSON.stringify([...got].sort()) === JSON.stringify([...want].sort());
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `\n     expected: ${want.join(', ') || 'none'}\n     got:      ${got.join(', ') || 'none'}`}`);
  if (show || !ok) for (const m of mails) console.log(`       [minute ${m.i}] Spårat: ${m.subject}\n         ${m.text.replace(/\n/g, '\n         ')}`);
}
{
  const m = cases.find(c => c[0] === 'uploads stalled with an old error')[1].find(x => x.key === 'uploads-failing' && x.kind === 'problem');
  const ok = /No error since the last good upload: it may be stuck/.test(m?.text ?? '') && /from before \(08:00\)/.test(m.text);
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} a stall's mail says no error came since the last good upload, the old error marked as from before${ok ? '' : `: ${m?.text}`}`);
  const down = cases.find(c => c[0].startsWith('the website answers 503'))[1].find(x => x.kind === 'problem');
  const none = cases.find(c => c[0].startsWith('the website gives no answer'))[1].find(x => x.kind === 'problem');
  const okS = /^The website does not answer \(since about 10:32\)/.test(down?.text ?? '') && /status 503/.test(down.text) && /status: none/.test(none?.text ?? '');
  if (!okS) bad++;
  console.log(`${okS ? 'ok  ' : 'FAIL'} the website's mail says the status (503; none when no answer)${okS ? '' : `: ${down?.text} | ${none?.text}`}`);
  const unread = cases.find(c => c[0].startsWith('the website answers 200 with something'))[1].find(x => x.kind === 'problem');
  const okU = /^The map's data on the site cannot be read \(since about 10:32\)/.test(unread?.text ?? '') && /status 200/.test(unread.text) && /\(not JSON\)/.test(unread.text) && /3 minutes running/.test(unread.text);
  if (!okU) bad++;
  console.log(`${okU ? 'ok  ' : 'FAIL'} the unreadable file's mail says the status (200), why it can't be read, and for how long${okU ? '' : `: ${unread?.text}`}`);
  // What counts as the map's data (monitor/rules.mjs liveFileProblem): the live file of that name.
  const slot = 360000000, good = JSON.stringify({ v: 1, t: slot * 5000 + 60, kind: 'live', trains: [[1]], passings: [], files: {} });
  const why = [liveFileProblem?.(good, slot), liveFileProblem?.('', slot), liveFileProblem?.('<html><body>Error 500</body></html>', slot), liveFileProblem?.('{"kind":"stats","t":1}', slot),
    liveFileProblem?.(good, slot + 3), liveFileProblem?.('[1,2]', slot), liveFileProblem?.(good.slice(0, 40), slot)];
  const okW = why[0] === null && why[1] === 'empty' && why[2] === 'not JSON' && why[3] === 'not a live file' && /does not match its name/.test(why[4] ?? '') && why[5] === 'not a live file' && why[6] === 'not JSON';
  if (!okW) bad++;
  console.log(`${okW ? 'ok  ' : 'FAIL'} a read of the live file: the file itself is fine; empty, an error page, another kind, another file's time, cut short are not${okW ? '' : `: ${JSON.stringify(why)}`}`);
  const late = cases.find(c => c[0] === 'part of the data late for 30 minutes')[1].find(x => x.kind === 'problem');
  const ok2 = /Late: disruptions \(newest \d+ min old; made every 5 min\)/.test(late?.text ?? '');
  if (!ok2) bad++;
  console.log(`${ok2 ? 'ok  ' : 'FAIL'} the late data's mail names the kind and its period${ok2 ? '' : `: ${late?.text}`}`);
  const never = cases.find(c => c[0] === 'a restart, and no stations file made since')[1].find(x => x.kind === 'problem');
  // (2026-12-05, later: of the stations and the day's overview the file from before the restart is named again, fetcher/
  // upload.mjs, so the mail no longer calls those missing for viewers; another kind never made still is)
  const okN = /Late: stations \(none made since the fetcher started 22 min ago\), stats \(newest 25 min old; made every 5 min\)\./.test(never?.text ?? '')
    && / not loading\)\. Of stations, viewers who open the page now get the last file from before the restart, when there was one\.\n/.test(never.text)
    && !/missing for viewers/.test(never.text) && !/missing for viewers|from before the restart/.test(late?.text ?? '');
  if (!okN) bad++;
  console.log(`${okN ? 'ok  ' : 'FAIL'} a kind never made since the start: the mail says so and since when, not "newest ... old"; of the stations, that the file from before is read${okN ? '' : `: ${never?.text}`}`);
  const mixed = cases.find(c => c[0] === 'a restart, and no stations file and no number index made since')[1].find(x => x.kind === 'problem');
  const okM = / not loading\)\. A part with none made since the start is missing for viewers who open the page now \(not stations\)\. Of stations, viewers who open the page now get the last file from before the restart, when there was one\.\n/.test(mixed?.text ?? '');
  if (!okM) bad++;
  console.log(`${okM ? 'ok  ' : 'FAIL'} ... and with another kind never made too: that part is missing for viewers, the stations not${okM ? '' : `: ${mixed?.text}`}`);
  const tapsCase = cases.find(c => c[0].startsWith('the timetable not heard of for 30 minutes'))[1];
  const taps = tapsCase.find(x => x.kind === 'problem'), tapsOk = tapsCase.find(x => x.kind === 'ok');
  const okT = /^No timetable changes from Trafikverket \(since about 10:40\)\.\n\nThe fetcher last heard from Trafikverket about the timetable \(changed times, tracks, cancellations\) 11 min ago\. Station boards and train cards show what was known then, and say "updated" with that time\.\n\nWhat to do: Trafikverket's stream of timetable changes may be down/.test(taps?.text ?? '')
    && taps.i === 40 && tapsOk?.subject === 'OK again: timetable changes arrive' && tapsOk.i === 60;
  if (!okT) bad++;
  console.log(`${okT ? 'ok  ' : 'FAIL'} the stuck timetable's mail: at the second minute past 10, how long ago it was heard of, what viewers see; "OK again" the minute it is back${okT ? '' : `: [${taps?.i}] ${taps?.text} | [${tapsOk?.i}] ${tapsOk?.subject}`}`);
  const full = cases.find(c => c[0].startsWith('R2 refuses every write'))[1].find(x => x.key === 'writes-refused' && x.kind === 'problem');
  const ok3 = /^R2 refuses every write/.test(full?.text ?? '') && /refused since 10:30/.test(full.text) && /R2's answer: "Failure"/.test(full.text)
    && /tell Claude/i.test(full.text) && /does not restart/.test(full.text);
  if (!ok3) bad++;
  console.log(`${ok3 ? 'ok  ' : 'FAIL'} the refused writes' mail says since when, R2's answer, where to look, and that the fetcher goes on by itself${ok3 ? '' : `: ${full?.text}`}`);
}
// Finding 4, the fetcher's side (fetcher/files.mjs lateKinds): which kinds' newest file is late.
{
  const now = at('2026-11-17T10:00');
  const late = lateKinds({ live: 'live-1.json', disruptions: `disruptions-${now - 16 * MIN}.json`, stats: `stats-${now - 14 * MIN}.json`,
    'passings-add': `passings-add-${now - 9 * MIN}.json`, 'taps-add': `taps-add-${now - 11 * MIN}.json`, stations: `stations-${now - 30 * 3600000}.json`, 'card-07': `card-07-${now - 99 * MIN}.json` }, now);
  const ok = JSON.stringify(late.map(k => k.kind)) === JSON.stringify(['disruptions', 'taps-add']) && late[0].every === 300;
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} late kinds: over 3 periods and 10 minutes (disruptions 16 min, taps-add 11 min); not stats 14 min, passings-add 9 min, stations 30 h, cards${ok ? '' : `: ${JSON.stringify(late)}`}`);
}
// Finding 7: a summary that throws still mails something, and the rules go on.
{
  const rules = createRules({ context: () => { throw new Error('made-up failure'); } });
  const got = [];
  for (let i = 0; i < 5; i++) got.push(...rules.step(normal(at('2026-11-17T06:58') + i * MIN)));
  const ok = got.length === 1 && got[0].kind === 'summary' && /could not be made: made-up failure/.test(got[0].text);
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} a summary that can't be made: one short mail instead, the monitor goes on${ok ? '' : `: ${JSON.stringify(got)}`}`);
}
// The summary's wording on the quiet night.
const s = cases.find(c => c[0].startsWith('the daily summary after'))[1].find(m => m.kind === 'summary');
if (!/1 problem/.test(s.subject)) { bad++; console.log(`FAIL summary subject: ${s.subject}`); }
const sr = cases.find(c => c[0].startsWith('a restart after a problem'))[1].find(m => m.kind === 'summary');
if (!/1 problem/.test(sr.subject) || !/trafikverket answers "too many requests"/i.test(sr.text)) { bad++; console.log(`FAIL the summary after a restart: ${sr.subject}`); }
else console.log('ok   the summary after a restart lists the problem mailed before it');
// The version in the summary (2026-11-23): each row says its version; an update within the 24 hours is named.
{
  const t0 = at('2026-11-17T06:00');
  const rows = Array.from({ length: 60 }, (_, i) => normal(t0 + i * MIN, { ver: i < 20 ? '0.7.0' : '0.8.0' }));
  const a = summary(rows, [], [], { versionText: 'Spårat 0.8.0 (commit abc1234)' }).text;
  const b = summary(rows.slice(30), [], [], { versionText: 'Spårat 0.8.0 (commit abc1234)' }).text;
  const ok = /Version: Spårat 0\.8\.0 \(commit abc1234\); updated to 0\.8\.0 at 17 nov\.? 06:20 \(from 0\.7\.0\)/.test(a) && /Version: Spårat 0\.8\.0 \(commit abc1234\), the whole time/.test(b);
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} the version in the summary${ok ? '' : `\n${a}\n${b}`}`);
}
// The summary as a page with graphs (2026-11-23; monitor/summary-mail.mjs): a whole made-up day with an outage, the
// days before and the viewers; every number in it, short enough for Gmail (it cuts a mail past 102 kB).
{
  const t0 = at('2026-11-23T07:01');
  const rows = Array.from({ length: 1440 }, (_, i) => {
    const r = normal(t0 + i * MIN, { trains: 100 + (i % 300), memMB: 300 + (i % 140), cpuPct: 2, ver: '0.8.0', bytesIn: 900000, bytesOut: 230000 });
    if (i >= 360 && i < 401) Object.assign(r, { trvFailed: 2, feeds: 'poll/poll', one: { status: 'error', age: null } });
    r.offline = isOffline(r);
    return r;
  });
  const days = [{ day: '2026-11-21', minutes: 1440, trainsMax: 265, bytesIn: 945e6, bytesOut: 247e6, memMax: 365, problems: 0 },
    { day: '2026-11-22', minutes: 1440, trainsMax: 365, bytesIn: 1041e6, bytesOut: 268e6, memMax: 427, problems: 0 },
    { day: '2026-11-22', minutes: 300, partial: true, trainsMax: 1, problems: 0 }];
  const viewers = { at: t0, error: null, days: [{ day: '2026-11-23', people: 412, app: 96, site: 316, peak: 23, peakAt: at('2026-11-23T17:35') }],
    hours: [{ t: at('2026-11-23T17:00'), people: 38, peak: 21 }] };
  const ctx = { versionText: 'Spårat 0.8.0 (commit abc1234)', days, viewers };
  const mails = [{ t: at('2026-11-23T13:42'), kind: 'offline', key: 'offline', subject: 'the internet was out 13:00–13:41 (41 min)' }];
  const s = summary(rows, mails, [], ctx);
  const kb = Buffer.byteLength(s.html) / 1000;
  const want = ['Spårat 0.8.0 (commit abc1234)', '>412<', 'app 96 · site 316', '>23<', 'at 17:35', '>399<', 'the internet was out 13:00–13:41', 'internet out 41 min',
    'Sun 22', 'Sat 21', '>1 041<', '>427<', 'People at once', 'most 21 at 17:00', 'Trains on the map', 'Running', 'Fetcher CPU', '<!--foot-->', 'watched 24 h of 24'];
  const missing = want.filter(w => !s.html.includes(w));
  check(`the summary page: ${kb.toFixed(1)} kB, every number in it, the days before (the whole day's line, not the part one)`,
    kb < 90 && !missing.length && !s.html.includes('>1<') && /Viewers: 2026-11-23 412 people \(app 96, site 316\), most at once 23 at 17:35/.test(s.text),
    `missing: ${missing.join(' | ')}`);
  // A day the fetcher could not count to its end (fetcher/viewers.mjs atLeast: the day's id limit, or a full day file;
  // 2026-12-05, v1 review r7-6): the mail says "at least", the page shows a plus.
  const capped = summary(rows, mails, [], { ...ctx, viewers: { ...viewers, days: [{ ...viewers.days[0], people: 20000, app: 0, site: 20000, atLeast: true }] } });
  check('the summary: a day counted only up to the limit says "at least 20000 people", the page "20 000+"; a whole day has neither',
    /Viewers: 2026-11-23 at least 20000 people \(/.test(capped.text) && />20\s000\+</.test(capped.html) && !/at least/.test(s.text) && !s.html.includes('412+'),
    capped.text.split('\n').find(l => l.startsWith('Viewers')));
  const none = summary(rows.slice(0, 600), [], [], { versionText: 'Spårat 0.7.0' });
  check('the summary page without the viewer count (before the release): says so, no viewer graphs, no empty week',
    none.html.includes('counted from the next release') && !none.html.includes('People at once') && none.html.includes('No days kept yet') && none.html.includes('watched 10 h of 24'));
}
// The daily mail counts the minutes the website did not answer (2026-12-05, TODO 114 "the daily mail"; the rows the
// site-down rule judges: 500/503/403, or no answer while the internet works). It counted the 429 and 404 minutes only,
// so a day with the site down an hour read like any other.
{
  const t0 = at('2026-11-23T07:01');
  const rows = Array.from({ length: 600 }, (_, i) => {
    const r = normal(t0 + i * MIN, { ver: '0.8.0' });
    if (i >= 100 && i < 110) r.one = { status: 503, age: null };
    if (i >= 200 && i < 205) r.one = { status: 'error', age: null };   // no answer, the internet fine
    if (i >= 300 && i < 320) Object.assign(r, { trvFailed: 2, feeds: 'poll/poll', one: { status: 'error', age: null } });   // the internet out: not the website's
    if (i === 400) r.one = { status: 429, age: null };
    if (i === 401) r.one = { status: 404, age: null };
    if (i >= 500 && i < 503) Object.assign(r, { up: false, one: { status: 'error', age: null } });   // the fetcher down too: can't tell, not counted
    r.offline = isOffline(r);
    return r;
  });
  const d = dayNumbers(rows), s = summary(rows, [], [], {}), quiet = summary(rows.slice(0, 90), [], [], {});
  const line = s.text.split('\n').find(l => l.startsWith('R2:')) ?? '';
  check('the daily mail counts the minutes the website did not answer (15: ten of 503, five of no answer; not the internet out, 429, 404 or the fetcher down)',
    d.siteDownMin === 15 && d.offlineMin === 20 && /, the website did not answer in 15 minute\(s\)/.test(line) && s.html.includes('website down 15 min')
      && dayNumbers(rows.slice(0, 90)).siteDownMin === 0 && !/website/.test(quiet.text) && !quiet.html.includes('website down'),
    `siteDownMin ${d.siteDownMin}, offlineMin ${d.offlineMin}; ${line}`);
}
// ... and the minutes the website answered "found" with something that is not the map's data (2026-12-05, left over
// from 3e26b45: that state got its mail, but the day's numbers did not count it).
{
  const t0 = at('2026-11-23T07:01');
  const rows = Array.from({ length: 600 }, (_, i) => {
    const r = normal(t0 + i * MIN, { ver: '0.8.0' });
    if (i >= 100 && i < 112) r.one = { status: 200, age: 5, clockOff: 0, bad: 'not JSON' };
    if (i >= 200 && i < 203) r.one = { status: 503, age: null };
    r.offline = isOffline(r);
    return r;
  });
  const d = dayNumbers(rows), s = summary(rows, [], [], {}), quiet = summary(rows.slice(0, 90), [], [], {});
  const line = s.text.split('\n').find(l => l.startsWith('R2:')) ?? '';
  check('the daily mail counts the minutes the map\'s data could not be read (12; the 3 minutes of 503 are the website\'s, not these)',
    d.siteUnreadableMin === 12 && d.siteDownMin === 3 && /, the website did not answer in 3 minute\(s\), the map's data could not be read in 12 minute\(s\)\.$/.test(line)
      && s.html.includes('; website down 3 min; data unreadable 12 min') && dayNumbers(rows.slice(0, 90)).siteUnreadableMin === 0 && !/could not be read/.test(quiet.text) && !quiet.html.includes('unreadable'),
    `siteUnreadableMin ${d.siteUnreadableMin}, siteDownMin ${d.siteDownMin}; ${line}`);
}
// The daily mail names the two biggest kinds of data from Trafikverket (2026-12-13, TODO 126: 10 Dec took 5 times the
// normal data and the total alone couldn't say from where); the three streams by plain name; none from an older fetcher.
{
  const t0 = at('2026-11-23T07:01');
  const rows = Array.from({ length: 600 }, (_, i) => normal(t0 + i * MIN, { ver: '0.8.0',
    bytesBy: i < 300 ? { 'stream TrainPosition TimeStamp': 2e6, 'ask TrainAnnouncement ScheduledDepartureDateTime': 1e6 } : { 'stream TrainAnnouncement ModifiedTime': 3e6 } }));
  const d = dayNumbers(rows), s = summary(rows, [], [], {}), old = summary(rows.map(({ bytesBy, ...r }) => r), [], [], {});
  check(`the daily mail names the biggest kinds of data in (${JSON.stringify(d.bytesBy)})`,
    d.bytesBy['stream TrainAnnouncement ModifiedTime'] === 9e8 && d.bytesBy['stream TrainPosition TimeStamp'] === 6e8
      && s.html.includes(' · most: the timetable changes stream 900 MB, the positions stream 600 MB') && !old.html.includes('most:'),
    s.html.match(/most:[^<]*/)?.[0] ?? 'no "most:"');
}
// The daily mail says how many quarters of the day Rewind has no history for (2026-12-05, v1 review r7-10; the
// fetcher's status counts them, fetcher/history.mjs, and the rows carry its newest word: historyMissing). A fetcher
// stopped for longer than a quarter left a hole in the day and nothing said so.
{
  const t0 = at('2026-11-23T07:01');
  const day = (missing, over = () => ({})) => Array.from({ length: 600 }, (_, i) => {
    const r = normal(t0 + i * MIN, { ver: '0.8.0', ...(missing === null ? {} : { historyMissing: i < 300 ? 0 : missing, historyQuarters: 96 }), ...over(i) });
    r.offline = isOffline(r);
    return r;
  });
  const holes = summary(day(2), [], [], {}), none = summary(day(0), [], [], {}), old = summary(day(null), [], [], {});
  // (the fetcher not answering in the last minutes: its newest word still counts)
  const down = summary(day(3, i => (i >= 590 ? { up: false, historyMissing: null, historyQuarters: null } : {})), [], [], {});
  const line = s => s.text.split('\n').find(l => l.startsWith('Fetcher')) ?? '';
  check('the daily mail says how many quarters of an hour Rewind has no history for (2 of the last 96); not on a whole day, nor for a fetcher that does not tell',
    /; Rewind has no history for 2 quarter\(s\) of an hour of the last 96\.$/.test(line(holes)) && holes.html.includes('Rewind: no history for 2 quarter(s) of an hour')
      && dayNumbers(day(2)).historyMissing === 2 && dayNumbers(day(0)).historyMissing === 0 && dayNumbers(day(null)).historyMissing === null
      && !/Rewind/.test(none.text) && !none.html.includes('Rewind') && !/Rewind/.test(old.text) && !old.html.includes('Rewind')
      && /Rewind has no history for 3 quarter\(s\)/.test(line(down)),
    `${line(holes)} | ${line(none)} | ${line(old)} | ${line(down)}`);
}
// The waiting mails over a restart (2026-12-05, v1 review, Codex's point 14; decisions C17): the mailer kept them in
// memory only, so a mail made while the mail server could not be reached was lost when the monitor restarted, and the
// rules' memory (kept) already said it was mailed. Now they are kept in a file beside the monitor's other files
// (mail-queue.json). The mailer itself with a pretend mail server (nothing is sent anywhere) and a pretend restart.
{
  const dir = mkdtempSync(join(tmpdir(), 'monitor-check-mail-'));
  const file = join(dir, 'mail-queue.json');
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const settings = { MAIL_HOST: '127.0.0.1', MAIL_USER: 'monitor', MAIL_PASS: 'x', MAIL_TO: 'owner' };
  let serverUp = false;
  const got = [], logs = [];
  const transport = { sendMail: async m => { if (!serverUp) throw new Error('the mail server refuses'); got.push(m.subject); }, close() {} };
  const start = () => createMailer(settings, m => logs.push(m), { file, transport });
  const more = () => `sent: ${got.join(' | ') || 'none'}\n     log: ${logs.join(' | ')}`;
  try {
    const now = Date.now();
    const a = start();
    a.send({ t: now - 3 * MIN, key: 'fetcher-down', kind: 'problem', subject: 'the fetcher is not running', text: 'one' });
    await wait(30);
    a.send({ t: now - MIN, key: 'summary', kind: 'summary', subject: 'daily summary', text: 'two', html: '<p>two</p><!--foot-->' });
    await wait(30);
    const waiting = a.stats().waiting;
    a.close();                 // the monitor stops with two mails waiting ...
    serverUp = true;
    const b = start();         // ... and starts again; the mail server works now
    await wait(100);
    check('mails waiting when the monitor restarts are sent after it, in order, once each',
      waiting === 2 && got.join(' | ') === 'Spårat: the fetcher is not running | Spårat: daily summary' && b.stats().waiting === 0, more());
    b.close();
    const c = start(); await wait(80); c.close();
    check('another restart sends nothing a second time', got.length === 2 && c.stats().waiting === 0, more());
    serverUp = false;
    const d = start();
    d.send({ t: now - 26 * 3600000, key: 'stale-file', kind: 'problem', subject: 'an old problem', text: 'old' });
    d.send({ t: now, key: 'site-down', kind: 'problem', subject: 'a new problem', text: 'new' });
    await wait(30); d.close();
    serverUp = true;
    const e = start(); await wait(100); e.close();
    check('after a restart a mail written over a day ago is dropped with a line in the log; the newer one is sent',
      got.length === 3 && got[2] === 'Spårat: a new problem' && logs.some(l => /dropped/.test(l) && /an old problem/.test(l) && /over a day/.test(l)), more());
    writeFileSync(file, '{ not a list of mails');
    const f = start();
    f.send({ t: Date.now(), key: 'clock-off', kind: 'problem', subject: 'after a broken file', text: 'x' });
    await wait(80); f.close();
    check('a file of waiting mails that can\'t be read: said in the log, the mailer goes on', got.at(-1) === 'Spårat: after a broken file' && logs.some(l => /mail-queue\.json/.test(l) && /could not be read/.test(l)), more());
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
function check(name, ok, more = '') { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `\n     ${more}`}`); }
await live();
console.log(bad ? `monitor check FAILED (${bad})` : 'monitor check ok');
process.exit(bad ? 1 : 0);

// The monitor itself for a few seconds (--test-minute-ms 1000: a "minute" is a second), against a pretend fetcher and
// a pretend outside-warning address (2026-11-23): one call a "minute"; the rows kept in its folder and read back after
// a restart; a dead address neither stops the rows nor mails.
async function live() {
  const ROOT = fileURLToPath(new URL('..', import.meta.url));
  const serve = handler => new Promise(res => { const s = createServer(handler).listen(0, '127.0.0.1', () => res(s)); });
  let spaceFull = true;
  const fetcher = await serve((req, res) => {
    const now = Date.now();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ now, up: 600, pid: 1, startedAt: now - 600000, memoryMB: 90,
      feeds: { positions: { mode: 'stream' }, passings: { mode: 'stream' }, newestReport: now - 3000 }, state: { trains: 100 },
      // (bytes by kind, 2026-12-13, TODO 126: one growing, one standing still, one with an odd name that is dropped)
      load: { asks: 1, askBytes: 1, streamBytes: 1, bytesBy: { 'stream TrainPosition TimeStamp': now, 'ask TrainStation': 7, '<b>x': 5 } }, sizes: {}, cpu: { user: 0, system: 0 },
      history: { quarters: 96, missing: 2, since: now - 3 * 86400000, more: '<b>' },   // (Rewind's holes, fetcher/history.mjs status; 2026-12-05)
      taps: { rows: 9, changes: 2, lastChangeAgo: 4, goodAgo: 42, messagesAgo: 60, days: ['<b>'] },   // (the timetable, fetcher/timetable.mjs stats; 2026-12-05)
      // (the kinds the fetcher calls late, fetcher/files.mjs lateKinds: until 2026-11-28 the monitor dropped them on the
      // way in and the "data stopped updating" mail never went; this pretend status had none, so nothing would have
      // caught it. An odd kind name is dropped. Not mailed here: the pretend fetcher has run only 10 minutes.)
      late: [{ kind: 'stations', age: 1500, every: 86400, never: true }, { kind: 'disruptions', age: 960, every: 300, more: '<b>' }, { kind: '<b>x', age: 1, every: 1 }],
      // (the first run only: R2 refusing every write, as fetcher/upload.mjs tells it, 2026-12-05; and its write cap, 2026-12-07)
      ...(spaceFull ? { upload: { ok: 5, failed: 9, connected: true, lastOkAt: now - 90000, lastError: 'Failure', lastErrorAt: now - 1000, writesRefused: 'Failure <b>', writesRefusedSince: now - 80000, writeCap: now - 70000 } } : {}),
      viewers: { at: now, error: null, days: [{ day: swedishParts(now).day, people: 5, app: 2, site: 3, peak: 4, peakAt: now, atLeast: true }, { day: '<b>x', people: 9 }],
        hours: [{ t: now - (now % 3600000), people: 5, peak: 4 }] } }));
  });
  let pings = 0;
  const pinger = await serve((req, res) => { pings++; res.writeHead(200); res.end('OK'); });
  // A pretend website (2026-12-05, the rest of Codex's point 1): every live file's name answers 200. The first run it
  // sends an error page as "found"; the second the live file of that name, packed as the site sends it.
  let siteBroken = true, siteGets = 0;
  const site = await serve((req, res) => {
    const slot = Number(/^\/live-(\d+)\.json$/.exec(req.url)?.[1] ?? NaN);
    if (!Number.isFinite(slot)) { res.writeHead(404); return res.end(); }
    if (req.method !== 'GET') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(); }
    siteGets++;
    if (siteBroken) { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<html><body>Service <b>unavailable</b></body></html>'); }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' });
    res.end(gzipSync(JSON.stringify({ v: 1, t: slot * 5000 + 60, kind: 'live', trains: [], passings: [], files: {} })));
  });
  // A pretend cost guard (count/worker.mjs GET /guard, 2026-12-07): shut the first run, open the second.
  const guard = await serve((req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(spaceFull ? { state: 'shut', writesHigh: true, writesMonth: true, why: 'reads <b> 120000', writesWhy: 'writes <b>', at: Date.now(), okAt: Date.now(), error: 'counts, page' }
      : { state: 'open', writesHigh: false, why: '', at: Date.now(), okAt: Date.now(), error: null })); });
  const dir = mkdtempSync(join(tmpdir(), 'monitor-check-'));
  const runMonitor = (pingUrl, seconds) => new Promise(res => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(MAIL_|MONITOR_|STATE_DIRECTORY$)/.test(k)));
    Object.assign(env, { MONITOR_FETCHER: `http://127.0.0.1:${fetcher.address().port}/status`, MONITOR_PORT: '0', MONITOR_DAY_DIR: dir, MONITOR_PING_URL: pingUrl,
      MONITOR_DATA_URL: `http://127.0.0.1:${site.address().port}/`, MONITOR_GUARD_URL: `http://127.0.0.1:${guard.address().port}/guard` });
    const p = spawn(process.execPath, ['monitor/main.mjs', '--env', join(dir, 'none.env'), '--test-minute-ms', '1000', '--minutes', String(seconds)], { cwd: ROOT, env });
    let out = '';
    p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
    p.on('exit', code => res({ code, out }));
  });
  const lines = () => readFileSync(join(dir, 'rows.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  const check = (name, ok, more = '') => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `\n${more}`}`); };
  try {
    const a = await runMonitor(`http://127.0.0.1:${pinger.address().port}/ping`, 8);
    const r1 = lines();
    check(`the monitor live: ${r1.length} rows kept, ${pings} calls to the warning address, version "${r1[0]?.ver}"`,
      a.code === 0 && r1.length >= 5 && Math.abs(pings - r1.length) <= 1 && r1.every(r => r.ver === 'dev' && r.up) && /started \(Spårat dev;/.test(a.out), a.out);
    const dayLine = JSON.parse(readFileSync(join(dir, 'days.jsonl'), 'utf8').trim().split('\n').at(-1));
    check(`the day file keeps the viewer count and its "at least" (${JSON.stringify(dayLine.viewers)}), an odd day name from the fetcher dropped`,
      dayLine.viewers?.people === 5 && dayLine.viewers.app === 2 && dayLine.viewers.peak === 4 && dayLine.viewers.atLeast === true && !readFileSync(join(dir, 'days.jsonl'), 'utf8').includes('<b>'));
    // The fetcher's "R2 refuses every write" reaches the rows and is mailed (the status is cleaned on its way in:
    // a field left out there is never mailed, as the late kinds were until 2026-11-28).
    check(`the monitor live: the fetcher's refused writes reach the rows ("${r1.at(-1)?.writesRefused}") and are mailed`,
      r1.at(-1)?.writesRefused === 'Failure ?b?' && r1.at(-1).writesRefusedSince > 0 && /problem: R2 refuses every write/.test(a.out), a.out);
    check(`the monitor live: the write cap (${r1.at(-1)?.writeCap > 0}) and the cost guard (${JSON.stringify(r1.at(-1)?.guard)}) reach the rows and are mailed`,
      r1.at(-1)?.writeCap > 0 && r1.at(-1).guard?.state === 'shut' && r1.at(-1).guard.writesHigh === true && r1.at(-1).guard.why === 'reads ?b? 120000'
        && /problem: the fetcher reached its daily write cap/.test(a.out) && /problem: the cost guard shut the site/.test(a.out) && /problem: many writes to R2/.test(a.out)
        && r1.at(-1).guard.writesMonth === true && r1.at(-1).guard.writesWhy === 'writes ?b?' && r1.at(-1).guard.okAt > 0 && r1.at(-1).guard.error === 'counts-page'
        && /problem: writes to R2 this month/.test(a.out) && r1.at(-1).page?.status === 'off' && r1.at(-1).countError === null && r1.at(-1).countAgo >= 0, a.out);
    check(`the monitor live: the fetcher's late kinds reach the rows (${JSON.stringify(r1.at(-1)?.late)}), an odd kind name dropped`,
      JSON.stringify(r1.at(-1)?.late) === JSON.stringify([{ kind: 'stations', age: 1500, every: 86400, never: true }, { kind: 'disruptions', age: 960, every: 300 }])
        && !/part of the map's data stopped updating/.test(a.out), a.out);
    check(`the monitor live: the fetcher's count of quarters without history reaches the rows (${r1.at(-1)?.historyMissing} of ${r1.at(-1)?.historyQuarters}) and the day file`,
      r1.at(-1)?.historyMissing === 2 && r1.at(-1).historyQuarters === 96 && dayLine.historyMissing === 2, JSON.stringify(r1.at(-1)));
    check(`the monitor live: the fetcher's bytes by kind reach the rows, only what grew, an odd name dropped (${JSON.stringify(r1.at(-1)?.bytesBy)})`,
      r1.slice(1).some(r => r.bytesBy?.['stream TrainPosition TimeStamp'] > 0) && r1.slice(1).every(r => !('<b>x' in (r.bytesBy ?? {})) && !('ask TrainStation' in (r.bytesBy ?? {}))), JSON.stringify(r1.map(r => r.bytesBy)));
    check(`the monitor live: how long ago the fetcher's timetable was last known good reaches the rows (${r1.at(-1)?.tapsAgo} s)`, r1.at(-1)?.tapsAgo === 42, JSON.stringify(r1.at(-1)));
    // The website's file is read, not only asked for: an error page sent as "found" is told in the rows and mailed.
    check(`the monitor live: the website answers 200 with an error page: the rows say the file can't be read ("${r1.at(-1)?.one?.bad}") and it is mailed`,
      siteGets > 0 && r1.slice(-3).every(r => r.one?.status === 200 && r.one.bad === 'not JSON') && /problem: the map's data on the site cannot be read/.test(a.out), a.out);
    spaceFull = false; siteBroken = false;
    const b = await runMonitor('http://127.0.0.1:1/ping', 6);
    const r2 = lines();
    check('after a restart, the website sends the live file again (packed): read as fine, and the mail that it is over',
      r2.slice(-3).every(r => r.one?.status === 200 && r.one.age !== null && r.one.bad === undefined) && /ok: OK again: the map's data on the site can be read/.test(b.out), b.out);
    check(`after a restart: ${r1.length} rows read back, ${r2.length - r1.length} more; a dead warning address logged once, no mail`,
      b.code === 0 && new RegExp(`kept from before: ${r1.length} minutes`).test(b.out) && r2.length >= r1.length + 3
        && (b.out.match(/outside warning: call failed/g) ?? []).length === 1 && !/problem|offline:/.test(b.out), b.out);
  } finally {
    fetcher.close(); pinger.close(); site.close(); guard.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
