// Counts the viewers from the count's lines (Max, 2026-11-23: "how many are using my app and site"; src/count.js
// sends, the count's Worker keeps "<unix time> <id> <a|s>" a line, one a viewer every 5 minutes while shown: since
// 2026-12-07 count/worker.mjs, read through fetcher/count-reader.mjs; until then count/i.php's day files over SFTP).
// Every 10 minutes the new lines of yesterday and today are read (only reading); the last 8 days once at the start. For each Swedish day: people (different ids), app and site,
// and the most at once (different ids in a 5-minute slot); for each hour the same. The monitor gets them in the
// fetcher's status (viewers) for its morning mail.
import { swedishDay, swedishParts, addDays, midnightOf } from '../src/clock.js';

const SLOT_MS = 5 * 60000;
const DAYS = 8;
// A day keeps at most this many different ids (2026-12-05, v1 review r7-6). The count caps a day (2 MB, about 77,000
// lines, at one.com; 45,000 lines since 2026-12-07), and anyone can post: with a new made-up id on every line each one was kept here, in a map
// and three sets, about 150 bytes a line: ~12 MB a day file, ~100 MB for the 8 files, in a program with a memory
// limit. A quarter of the lines a full file holds: ~3 MB a day at worst. An id past the limit is not counted at all
// (people, the hours, most at once), an id already known still is, and the day's counts say atLeast: true.
export const IDS_MAX = 20000;
// The count takes no more lines for a day past this many (count/worker.mjs LINES_MAX): what was sent after that is
// lost, so that day's counts are "at least" too.
export const LINES_FULL = 45000;

// One day's counts, built up line by line.
function newDay(day) {
  return { day, offset: 0, rest: '', ids: new Map(), hours: new Map(), slots: new Map(), done: false };
}
export function addLines(d, text) {
  const all = d.rest + text;
  const end = all.lastIndexOf('\n');
  d.rest = end < 0 ? all : all.slice(end + 1);
  if (end < 0) return;
  for (const line of all.slice(0, end).split('\n')) {
    const m = /^(\d{9,11}) ([a-z0-9]{12}) ([as])$/.exec(line.trim());
    if (!m) continue;
    const t = Number(m[1]) * 1000, id = m[2], kind = m[3];
    if (swedishDay(t) !== d.day) continue;
    if (!d.ids.has(id)) {
      if (d.ids.size >= IDS_MAX) { d.more = true; continue; }   // the day's limit: not kept, the counts say "at least"
      d.ids.set(id, kind);
    } else if (kind === 'a') d.ids.set(id, kind);   // an id seen in the app counts as app
    const p = swedishParts(t), hourKey = t - p.minute * 60000 - (t % 60000);
    (d.hours.get(hourKey) ?? d.hours.set(hourKey, { t: hourKey, ids: new Set(), slots: new Map() }).get(hourKey)).ids.add(id);
    const slot = Math.floor(t / SLOT_MS);
    (d.slots.get(slot) ?? d.slots.set(slot, new Set()).get(slot)).add(id);
    const h = d.hours.get(hourKey);
    (h.slots.get(slot) ?? h.slots.set(slot, new Set()).get(slot)).add(id);
  }
}
const most = slots => { let n = 0, at = null; for (const [s, ids] of slots) if (ids.size > n) { n = ids.size; at = s * SLOT_MS; } return { n, at }; };
export function dayCounts(d) {
  let app = 0; for (const k of d.ids.values()) if (k === 'a') app++;
  const peak = most(d.slots);
  // atLeast (only when true): ids were left out at IDS_MAX, or the day's file is full and later visits were lost.
  return { day: d.day, people: d.ids.size, app, site: d.ids.size - app, peak: peak.n, peakAt: peak.at,
    ...(d.more || d.offset >= LINES_FULL ? { atLeast: true } : {}) };
}
export function hourCounts(d) {
  return [...d.hours.values()].sort((a, b) => a.t - b.t).map(h => ({ t: h.t, people: h.ids.size, peak: most(h.slots).n }));
}

// read(day, from) -> { text, lines, more }: the day's lines from its from-th on (fetcher/count-reader.mjs); offset counts
// lines; a day is read until the count says no more.
export function createViewers({ read, log = () => {}, now = () => Date.now() }) {
  const days = new Map();   // day -> its counts
  const stats = { at: null, error: null, reads: 0 };
  let started = false, busy = false;

  async function readDay(day) {
    const d = days.get(day) ?? newDay(day);   // (kept only once read: an unreachable count shows no empty days)
    for (let more = true; more;) {
      const r = await read(day, d.offset);
      if (r.lines) days.set(day, d);   // (a day without lines is not listed, as a day without a file was)
      stats.reads++;
      d.offset += r.lines;
      addLines(d, r.text);
      more = r.more && r.lines > 0;
    }
  }
  let again = null;   // a failed read tried again after a minute, not at the next round in 10 (review 2026-11-28, finding 5)
  async function round() {
    if (busy) return;
    busy = true;
    try {
      const today = swedishDay(now()), yesterday = addDays(today, -1);
      if (!started) {
        // At the start, the last 8 days (a day without lines reads nothing).
        for (let k = DAYS - 1; k >= 0; k--) await readDay(addDays(today, -k));
        started = true;
      } else {
        for (const day of [yesterday, today]) if (day === today || !days.get(day)?.done) await readDay(day);
        // Yesterday's file read once more after its end, then left as it is.
        if (days.has(yesterday) && now() - midnightOf(today) > 3600000) days.get(yesterday).done = true;
      }
      for (const day of days.keys()) if (day < addDays(today, -(DAYS - 1))) days.delete(day);
      stats.at = now(); if (stats.error) log('viewers: read again'); stats.error = null;
    } catch (e) {
      if (!stats.error) log(`viewers: ${e.message}`);   // (logged once, however long it lasts)
      stats.error = String(e.message).slice(0, 200);
      if (!again) { again = setTimeout(() => { again = null; round(); }, 60000); again.unref?.(); }
    } finally { busy = false; }
  }
  function status() {
    const sorted = [...days.values()].sort((a, b) => (a.day < b.day ? -1 : 1));
    const cut = now() - 25 * 3600000;
    return {
      at: stats.at, error: stats.error,
      days: sorted.map(dayCounts),
      hours: sorted.flatMap(hourCounts).filter(h => h.t > cut - 3600000),
    };
  }
  return { round, status };
}
