// The planned-maintenance notice (src/notice.js, tools/deploy.mjs notice; Max, 2026-12-09), offline, in a second:
// what shows when (ahead from 24 h before; down only while the data is paused after the start; late for 12 h past the
// end; nothing once the data flows after the start; a test page's `as` whatever the data), the command's times in
// Swedish time (today, tomorrow, a date, past midnight, the clock-change days, wrong ones refused), the file kept a
// minute and never deleted by a page run, Cloudflare's rule letting it through, and the command's wrong options
// stopping before any settings are read.
// Run: node tools/notice-check.mjs     exit code 0: all hold; 1: one failed.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { noticeOf, noticeState, parseWindow, dayFrom, NOTICE_AHEAD_MS, NOTICE_LATE_MS, NOTICE_FILE } from '../src/notice.js';
import { cacheControlFor, contentTypeFor, OURS, PAGE_FILES, pageNameOk, noticeJson, NOTICE_CACHE } from './deploy.mjs';
import { hhmm, swedishDay } from '../src/clock.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
let failed = 0;
const ok = (c, what, more = '') => { if (!c) failed++; console.log(`${c ? 'ok  ' : 'FAIL'} ${what}${c || !more ? '' : `\n     ${more}`}`); };
const H = 3600e3, M = 60000;

// --- What shows when ---
const from = Date.parse('2026-12-09T21:00:00Z'), until = from + H, n = noticeOf({ v: 1, from, until, set: 0 });
const table = [
  ['a day and a minute before', from - NOTICE_AHEAD_MS - M, false, null],
  ['24 h before', from - NOTICE_AHEAD_MS, false, 'ahead'],
  ['a minute before, data flowing', from - M, false, 'ahead'],
  ['a minute before, data paused (home dark early)', from - M, true, 'ahead'],
  ['at the start, data still flowing', from, false, null],
  ['at the start, data paused', from, true, 'down'],
  ['in the middle, paused', from + 30 * M, true, 'down'],
  ['in the middle, data back (work done early)', from + 30 * M, false, null],
  ['at the end, paused', until, true, 'down'],
  ['past the end, paused', until + M, true, 'late'],
  ['12 h past the end, paused', until + NOTICE_LATE_MS, true, 'late'],
  ['12 h and a minute past, paused (a forgotten notice)', until + NOTICE_LATE_MS + M, true, null],
  ['past the end, data flowing', until + M, false, null],
];
const wrong = table.filter(([, t, p, want]) => noticeState(n, t, p) !== want).map(([w, t, p, want]) => `${w}: ${noticeState(n, t, p)} (wanted ${want})`);
ok(!wrong.length, `what shows when: ${table.length} moments (ahead from 24 h before, down only paused after the start, late 12 h, none with data after the start)`, wrong.join('; '));
ok(noticeState(null, from, true) === null && noticeState(noticeOf({ v: 1 }), from, true) === null, 'no notice, or an empty file: nothing, whatever the data does');
const forced = noticeOf({ v: 1, from, until, as: 'down' });
ok(noticeState(forced, from - 3 * NOTICE_AHEAD_MS, false) === 'down' && noticeState(noticeOf({ v: 1, from, until, as: 'late' }), 0, false) === 'late',
  "a test page's `as` shows that look whatever the time and the data");
ok(noticeOf({ v: 1, from, until: from }) === null && noticeOf({ v: 1, from: 'x', until }) === null && noticeOf('junk') === null
  && noticeOf({ v: 1, from, until, as: 'other' })?.as === null && noticeOf({ v: 2, from, until, extra: 1 })?.from === from,
  'a file it cannot read is no notice; an unknown `as` is left out; a newer file\'s known fields still read (the files only gain fields)');

// --- The command's times (Swedish time) ---
const at = Date.parse('2026-12-09T12:00:00Z');   // (13:00 in Stockholm, winter)
const show = w => (w.error ? `error: ${w.error}` : `${swedishDay(w.from)} ${hhmm(w.from)} – ${swedishDay(w.until)} ${hhmm(w.until)}`);
const times = [
  ['22:00-23:00', '2026-12-09 22:00 – 2026-12-09 23:00'],
  ['9:05-9:45', '2026-12-09 09:05 – 2026-12-09 09:45'],
  ['22:00–01:30', '2026-12-09 22:00 – 2026-12-10 01:30'],
  ['tomorrow 08:00-10:00', '2026-12-10 08:00 – 2026-12-10 10:00'],
  ['2026-12-31 23:30-00:30', '2026-12-31 23:30 – 2027-01-01 00:30'],
  ['2027-03-28 01:00-04:00', '2027-03-28 01:00 – 2027-03-28 04:00'],   // (the clocks go forward at 02:00)
  ['2027-10-31 01:00-04:00', '2027-10-31 01:00 – 2027-10-31 04:00'],   // (and back at 03:00)
  ['2027-07-01 22:00-23:00', '2027-07-01 22:00 – 2027-07-01 23:00'],   // (summer time)
];
const badTimes = times.filter(([s, want]) => show(parseWindow(s, at)) !== want).map(([s, want]) => `${s}: ${show(parseWindow(s, at))} (wanted ${want})`);
ok(!badTimes.length, `the command's times: ${times.length} (today, tomorrow, a date, past midnight, both clock changes, summer)`, badTimes.join('; '));
ok(parseWindow('2027-07-01 22:00-23:00', at).from === Date.parse('2027-07-01T20:00:00Z') && parseWindow('22:00-23:00', at).from === Date.parse('2026-12-09T21:00:00Z'),
  'summer and winter offsets: 22:00 is 20:00 UTC in July, 21:00 UTC in December');
const refusedTimes = ['25:00-26:00', '22:60-23:00', '22-23', 'tonight 22:00-23:00', '2026-13-01 22:00-23:00', '', 'off'].filter(s => !parseWindow(s, at).error);
ok(!refusedTimes.length, 'a wrong time is refused (25:00, 22:60, 22-23, tonight, month 13, empty, off)', `taken: ${refusedTimes.join(', ')}`);
ok(dayFrom(from, at) === 0 && dayFrom(from + 20 * H, at) === 1 && dayFrom(from + 40 * H, at) === '2026-12-11', 'today, tomorrow, else the date (the words before the times)');

// --- The file on the site ---
ok(cacheControlFor(NOTICE_FILE) === NOTICE_CACHE && NOTICE_CACHE === 'public, max-age=60' && contentTypeFor(NOTICE_FILE) === 'application/json',
  'notice.json is JSON, kept a minute (by Cloudflare too: one R2 read a minute however many ask)');
ok(OURS.has(NOTICE_FILE), "a page run never deletes it (one of the site's own names, as the paused page)");
ok(PAGE_FILES.includes(NOTICE_FILE) && pageNameOk(NOTICE_FILE), "Cloudflare's rule lets it through (built from PAGE_FILES; the site and the test pages)");
const set = JSON.parse(noticeJson({ from, until }, 5, 'down')), none = JSON.parse(noticeJson(null, 5));
ok(set.from === from && set.until === until && set.as === 'down' && set.v === 1 && none.v === 1 && !('from' in none) && !('as' in JSON.parse(noticeJson({ from, until }, 5))),
  'the file: from, until, when set, and `as` only when given; off: an empty one');

// --- The command's wrong options stop before any settings are read ---
const run = (...a) => spawnSync(process.execPath, ['tools/deploy.mjs', ...a], { cwd: ROOT, encoding: 'utf8' });
const NOFILE = 'Z:/no/such/settings.env';
const stops = [
  [['notice', '--env', NOFILE, '--at', '22:00-23:00', '--as', 'down'], '--as on the site'],
  [['notice', '--env', NOFILE, '--sub', 'dev', '--at', '22:00-23:00', '--as', 'broken'], '--as with an unknown look'],
  [['notice', '--env', NOFILE, '--sub', 'dev', '--as', 'down'], '--as without --at'],
  [['page', '--env', NOFILE, '--at', '22:00-23:00'], '--at with page'],
  [['notice', '--env', NOFILE, '--at', '25:00-26:00'], 'a wrong time'],
  [['notice', '--env', NOFILE, '--at', '2020-01-01 22:00-23:00'], 'a time already over'],
];
const went = stops.filter(([a]) => { const r = run(...a); return r.status !== 2 || /can't read the settings file/.test(r.stdout); }).map(([, w]) => w);
ok(!went.length, `wrong options stop the run before the settings are read (${stops.length}: --as on the site, an unknown look, --as alone, --at elsewhere, a wrong time, one over)`, `went on: ${went.join(', ')}`);
const right = run('notice', '--env', NOFILE, '--sub', 'dev', '--at', 'tomorrow 22:00-23:00', '--as', 'down');
ok(right.status === 2 && /can't read the settings file/.test(right.stdout), 'right options get as far as the settings file (none here)', right.stdout.trim().slice(-200));

console.log(failed ? `\n${failed} failed` : '\nall hold');
process.exit(failed ? 1 : 0);
