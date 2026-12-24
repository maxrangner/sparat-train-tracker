// The page's clock. Live it is this computer's clock; in a replay (src/replay-source.js) it runs from the
// recording's start, at normal speed, so everything that reads the time sees the recording's time.
let offset = 0;

export const now = () => Date.now() + offset;

// From now on the clock says t (ms) and runs on from there.
export function setClock(t) { offset = t - Date.now(); }

// Every time on the screen is Swedish time, wherever the phone is (Max, 2026-11-13: abroad the times followed the
// phone's own time zone, and a search around Swedish midnight asked for the wrong day).
const SWEDEN = 'Europe/Stockholm';
// (each formatter made once: toLocaleTimeString with options builds a new one on every call, and Rewind's ribbon
// asked for its hours 10 times a second: 5-7 % of the page's time there on a slowed phone; the same text at 1,036,857
// moments over two years, docs/look-and-screens.md "Rewind's frame rate far out")
const hhmmFmt = new Intl.DateTimeFormat('sv-SE', { hour: '2-digit', minute: '2-digit', timeZone: SWEDEN });
const hhmmssFmt = new Intl.DateTimeFormat('sv-SE', { hour: 'numeric', minute: 'numeric', second: 'numeric', timeZone: SWEDEN });
// (the day from its parts, not from the formatted text: 'YYYY-MM-DD' is how sv-SE writes a date in today's browsers,
// but nothing promises it for every phone's for years, and the day names files and asks; format-lock prep, 2026-12-16)
const dayFmt = new Intl.DateTimeFormat('en-US', { timeZone: SWEDEN, year: 'numeric', month: '2-digit', day: '2-digit', numberingSystem: 'latn' });
// (a time that isn't one gives 'Invalid Date' as toLocaleTimeString did, not an error; the review of 2026-12-02)
const fmtOf = f => (t) => { const d = new Date(t); return Number.isNaN(d.getTime()) ? 'Invalid Date' : f.format(d); };
export const hhmm = fmtOf(hhmmFmt);
export const hhmmss = fmtOf(hhmmssFmt);
// The Swedish day of moment t, as YYYY-MM-DD (the day a train number is looked up for).
export const swedishDay = (t) => {
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return 'Invalid Date';
  const p = {};
  for (const x of dayFmt.formatToParts(d)) p[x.type] = x.value;
  return `${p.year}-${p.month}-${p.day}`;
};
// Date passes (TODO 62, 2026-11-22): one copy of each, right on the 23- and 25-hour days and whatever the computer's
// own time zone (the Linux PC's, a phone abroad).
// Swedish midnight of moment t (ms). Swedish time is UTC+1 or +2, and the clock never changes at midnight.
export function swedishMidnight(t) {
  const utc = Date.parse(`${swedishDay(t)}T00:00:00Z`);
  if (!Number.isFinite(utc)) return NaN;   // (a bad time: NaN as before formatToParts, never a thrown error; the code review of 2026-12-17, finding 8)
  return utc - swedishParts(utc).hour * 3600000;   // (Swedish time is 1 or 2 h ahead at UTC midnight)
}
// Swedish midnight starting a day 'YYYY-MM-DD'.
const midnights = new Map();   // (each day's midnight once: Rewind's bar asked 10 times a second, through toLocaleString; 2026-12-02)
export const midnightOf = (day) => { let m = midnights.get(day); if (m === undefined) { m = swedishMidnight(Date.parse(`${day}T12:00:00Z`)); if (midnights.size > 400) midnights.clear(); midnights.set(day, m); } return m; };
// A day n calendar days from 'YYYY-MM-DD' (not ± 24 h: around a clock change that lands on the wrong day).
export function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
// Moment t in Swedish time: { day 'YYYY-MM-DD', hour 0-23, minute }.
const partsFmt = new Intl.DateTimeFormat('sv-SE', { timeZone: SWEDEN, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', numberingSystem: 'latn' });
export function swedishParts(t) {
  const p = Object.fromEntries(partsFmt.formatToParts(new Date(t)).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), minute: Number(p.minute) };
}
