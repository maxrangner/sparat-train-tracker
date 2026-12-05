// The stops Trafikverket took out of trains' plans, for every day (TODO 77, 2026-11-28; Max: "Fixen på servern låter
// bra", "Ja, på disk"). A stop taken out says the train runs another way (src/trip.js planChanges), but Trafikverket
// keeps a deleted row only about 25 hours (measured 2026-11-28), and the fetcher holds only yesterday, today and from
// 18:00 tomorrow: a stop taken out two days ahead was gone from both before the day came. The change stream brings every
// change when it is made, for any day; here each deleted stop is kept until its day has passed, and put back into its
// day's rows when that day is loaded (fetcher/timetable.mjs), so the card files carry it as before (a row with the
// Deleted flag; no new file kind).
//   - Only stops (Advertised): Trafikverket clears every passed passing about a day after, ~2,500 an hour.
//   - The newest change wins: the same row again, not deleted (a stop put back), takes the deletion away (Codex,
//     2026-11-28: "reinstatement part of the design").
//   - On disk (file: --state-dir's deleted.json) so a restart keeps it: written only when changed, at most every
//     SAVE_MS, to a temporary file first and then renamed (never half written). Without a file: memory only.
//   - At most MAX rows; past it the days furthest ahead go first, said in the log.
//   - Only days not yet over (yesterday on: its night trains still run). Every night at about 02:38 Trafikverket marks a
//     whole day four days back as deleted, every stop of it at once (measured 2026-12-05: 68,132 rows for 1 December,
//     02:37-02:39 UTC; no other deleted stop in those 25 hours). Taken in, that clean-up filled the list past MAX, and
//     the cap then dropped the days furthest ahead first: the real stops taken out of coming days, the very thing kept
//     here. And the ask-back at a start (fetcher/timetable.mjs backfill) was too big for Trafikverket to answer.
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { swedishDay, addDays } from '../src/clock.js';

const SAVE_MS = 5 * 60000, MAX = 50000;
const dayOf = a => String(a.ScheduledDepartureDateTime ?? '').slice(0, 10);
// A row's identity: its public and internal number (either can be missing: Skövde's deleted rows had no internal
// number), its day, place, event and planned time.
export const deletedKey = a => `${a.AdvertisedTrainIdent ?? ''}|${a.OperationalTrainNumber ?? ''}|${dayOf(a)}|${a.LocationSignature}|${a.ActivityType}|${a.AdvertisedTimeAtLocation}`;
const counts = a => Boolean(a?.Advertised && a.LocationSignature && a.AdvertisedTimeAtLocation && dayOf(a) && (a.AdvertisedTrainIdent || a.OperationalTrainNumber));

export function createDeleted({ file = null, log = () => {}, now = () => Date.now() } = {}) {
  const rows = new Map();   // key -> { a, mod }
  let dirty = false, lastSave = 0, savedAt = null;
  // The first day still kept: yesterday (Swedish), as fetcher/timetable.mjs calls expire() with.
  const firstDay = () => addDays(swedishDay(now()), -1);
  if (file && existsSync(file)) {
    try {
      const f = JSON.parse(readFileSync(file, 'utf8')), from = firstDay();
      for (const x of f.rows ?? []) if (counts(x.a) && dayOf(x.a) >= from) rows.set(deletedKey(x.a), x);
      savedAt = f.savedAt ?? null;
      log(`deleted stops: ${rows.size} read from ${file} (saved ${savedAt ? new Date(savedAt).toISOString() : 'never'})`);
    } catch (e) { log(`deleted stops: ${file} not read (${e.message}); starting empty`); }
  }
  function cap() {
    if (rows.size <= MAX) return;
    const days = [...new Set([...rows.values()].map(x => dayOf(x.a)))].sort().reverse();
    for (const d of days) {
      if (rows.size <= MAX) break;
      for (const [k, x] of rows) if (dayOf(x.a) === d) rows.delete(k);
      log(`deleted stops: over ${MAX}, the stops of ${d} dropped`);
    }
  }
  return {
    firstDay,
    // A row as it came (a day not yet over; an older one is Trafikverket's clean-up, above): a deleted stop kept, the
    // same row not deleted takes a kept one away. -> true when changed.
    see(a, mod) {
      if (!counts(a) || dayOf(a) < firstDay()) return false;
      const k = deletedKey(a), had = rows.get(k);
      if (had && had.mod > mod) return false;
      if (a.Deleted) { rows.set(k, { a, mod }); cap(); dirty = true; return true; }
      if (had) { rows.delete(k); dirty = true; return true; }
      return false;
    },
    forDay: day => [...rows.values()].filter(x => dayOf(x.a) === day),
    // Days before `day` (YYYY-MM-DD) are over: their stops go.
    expire(day) { for (const [k, x] of rows) if (dayOf(x.a) < day) { rows.delete(k); dirty = true; } },
    get size() { return rows.size; },
    get savedAt() { return savedAt; },
    // To disk when changed, at most every SAVE_MS (force: now, e.g. when stopping).
    save(force = false) {
      if (!file || !dirty || (!force && now() - lastSave < SAVE_MS)) return false;
      const t = now(), body = JSON.stringify({ v: 1, savedAt: t, rows: [...rows.values()] });
      try {
        writeFileSync(`${file}.tmp`, body);
        renameSync(`${file}.tmp`, file);
        dirty = false; lastSave = t; savedAt = t;
        return true;
      } catch (e) { log(`deleted stops: not saved (${e.message})`); lastSave = t; return false; }
    },
  };
}
