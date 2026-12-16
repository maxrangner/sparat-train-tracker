// Planned maintenance (Max, 2026-12-09: "If I need to move my server for example, it should not just go dead, but
// display a message"; the plan he said yes to the same day). A small file beside the page, notice.json on spårat.app
// (and dev/notice.json for /dev), put there by `node tools/deploy.mjs notice` from this PC: it lives on Cloudflare,
// not on the Linux PC, so it shows while that PC is off. It holds the work's start and end (ms), or nothing.
//   ahead  from 24 h before the start until the start: a pill above the bar, "Maintenance today 22:00–23:00"
//   down   from the start, while the live data is paused, until the end: no live trains on the map (old data is not
//          shown as if live), the pill "Maintenance · live back around 23:00"; Rewind works (the day's files are on
//          the site, src/files-source.js findLast)
//   late   past the end and the data still paused, for at most 12 h: "Maintenance is taking longer than planned"
//   (none) data flowing after the start: the work is done (or not started yet), the pill goes by itself; the file
//          need not be cleared (`notice --at off` clears it)
// A test page's file may say `as` (ahead, down, late): shown as that whatever the data does, so /dev can show the
// "down" look while the real data flows (deploy.mjs writes it only with --sub).
// Plain JavaScript with no page parts but startNotice, so tools/deploy.mjs and tools/notice-check.mjs use the rest.
import { swedishDay, swedishParts, midnightOf, addDays } from './clock.js';
import { appNotesOf } from './app-notes.js';

export const NOTICE_FILE = 'notice.json';
export const NOTICE_AHEAD_MS = 24 * 3600e3;
export const NOTICE_LATE_MS = 12 * 3600e3;
const STATES = ['ahead', 'down', 'late'];

// The file's contents -> { from, until, as } or null (nothing planned, or not a notice this page reads).
export function noticeOf(json) {
  if (!json || typeof json !== 'object') return null;
  const { from, until, as } = json;
  if (!Number.isFinite(from) || !Number.isFinite(until) || until <= from) return null;
  return { from, until, as: STATES.includes(as) ? as : null };
}

// What shows at moment t: 'ahead' | 'down' | 'late' | null. paused: the live data is paused (src/files-source.js).
export function noticeState(n, t, paused) {
  if (!n) return null;
  if (n.as) return n.as;
  if (t < n.from - NOTICE_AHEAD_MS) return null;
  if (t < n.from) return 'ahead';
  if (!paused) return null;
  if (t <= n.until) return 'down';
  if (t <= n.until + NOTICE_LATE_MS) return 'late';
  return null;
}

// Which day moment `at` is, seen from t: 0 today, 1 tomorrow (Swedish days), else its date 'YYYY-MM-DD'.
export function dayFrom(at, t) {
  const d = swedishDay(at), today = swedishDay(t);
  if (d === today) return 0;
  if (d === addDays(today, 1)) return 1;
  return d;
}

// The command's time (tools/deploy.mjs notice --at): 'HH:MM-HH:MM' (today), 'tomorrow HH:MM-HH:MM' or
// 'YYYY-MM-DD HH:MM-HH:MM', Swedish time; an end before the start is the next day. t: now. -> { from, until } or
// { error }.
export function parseWindow(text, t) {
  const m = /^\s*(?:(tomorrow|\d{4}-\d\d-\d\d)\s+)?(\d{1,2}):(\d\d)\s*[-–]\s*(\d{1,2}):(\d\d)\s*$/.exec(text ?? '');
  if (!m) return { error: `"${text}" is not a time like 22:00-23:00, tomorrow 22:00-23:00 or 2026-12-10 22:00-23:00` };
  const [, dayWord, h1, m1, h2, m2] = m;
  const today = swedishDay(t);
  const day = !dayWord ? today : dayWord === 'tomorrow' ? addDays(today, 1) : dayWord;
  if (dayWord && dayWord !== 'tomorrow' && Number.isNaN(Date.parse(`${day}T12:00:00Z`))) return { error: `${day} is not a date` };
  for (const [h, mm] of [[h1, m1], [h2, m2]]) if (Number(h) > 23 || Number(mm) > 59) return { error: `${h}:${mm} is not a time` };
  const from = swedishAt(day, Number(h1), Number(m1));
  let until = swedishAt(day, Number(h2), Number(m2));
  if (until <= from) until = swedishAt(addDays(day, 1), Number(h2), Number(m2));
  return { from, until };
}
// The moment of Swedish time hh:mm on a day (right on the days the clocks change, as far as such a time exists).
function swedishAt(day, hh, mm) {
  let at = midnightOf(day) + (hh * 60 + mm) * 60000;
  const p = swedishParts(at);
  if (p.day === day) at += ((hh * 60 + mm) - (p.hour * 60 + p.minute)) * 60000;
  return at;
}

// The page: asks for the file on opening and every ASK_MS while shown (Cloudflare keeps it a minute, so the viewers
// cost no reads of their own; deploy.mjs gives it max-age=60), after a failure every FAILED_MS. url: null (a page
// with no site: the key page, a replay) asks nothing. -> { get current() (noticeOf's answer), get app() (src/app-notes.js appNotesOf's), set(json) (the
// tools, DEV only through window.__notice) }
const ASK_MS = 2 * 60000, FAILED_MS = 10 * 60000, ASK_LIMIT_MS = 15000;
export function startNotice(url) {
  let current = null, app = null, timer = null;   // (app: the file's app part, src/app-notes.js)
  async function ask() {
    clearTimeout(timer);
    if (document.hidden) { timer = null; return; }   // (asked again when shown)
    let wait = ASK_MS;
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(ASK_LIMIT_MS), cache: 'no-cache' });
      if (!r.ok) throw new Error(`${r.status}`);
      const j = await r.json();
      current = noticeOf(j); app = appNotesOf(j);
    } catch (e) { wait = FAILED_MS; console.warn('notice:', e.message); }
    timer = setTimeout(ask, wait);
  }
  if (url) {
    ask();
    document.addEventListener('visibilitychange', () => { if (!document.hidden && !timer) ask(); });
  }
  return { get current() { return current; }, get app() { return app; }, set(json) { current = noticeOf(json); app = appNotesOf(json); } };
}
