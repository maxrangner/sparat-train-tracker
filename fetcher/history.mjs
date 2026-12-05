// The day (Rewind), gathered and kept over a restart. Until 2026-12-05 this was historyTick in fetcher/main.mjs with
// everything in memory only (v1 review r7-10; Codex's point 16): every restart of the fetcher (an update, a crash, the
// memory limit, "uploads stuck") lost the minutes of the quarter being gathered, so that quarter's file began at the
// restart, and lost the day's overview so far, so Rewind's bars from before the restart were gone from the next
// overview. Nobody was told.
//   - As before: with the first live file of each minute a sample of every train (fetcher/state.mjs sampleHistory), and
//     when a 15-minute slot has ended its file (history-<slot>.json, fetcher/files.mjs buildHistory) and the day's
//     overview (daysum: every slot's counts for the last day). A slot this run started in the middle of goes out with
//     what it has. The files come out in the format they always had.
//   - New: after each sample (once a minute) the slot being gathered and the overview's counts are written to `file`
//     (--state-dir's history-now.json.gz, beside deleted.json: a temporary file first, then renamed, so never half
//     written; packed, about the size of a history file). At the start it is read: the slot still running goes on from
//     its samples (a restart of a minute costs that minute); a slot that has ended meanwhile, not yet made into its
//     file, goes out with what it had; the counts of the slots still within the day come back. Anything older, or
//     of a shape not known, is left unread. Without a file: memory only, as before.
//   - status(t): how many of the last day's quarters have no history file, as far as this is known (from the first
//     start that kept the file: `since`), for the monitor's daily mail.
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { buildHistory, buildDaySum } from './files.mjs';
import { HISTORY_MS, HISTORY_EVERY_MS, historySlot, historyUntil, historyCounts, historyOf } from '../src/live-file.js';

export const KEPT_NAME = 'history-now.json.gz';
const DAY_SLOTS = 24 * 3600000 / HISTORY_MS;
const whole = n => Number.isInteger(n) && n >= 0;

// What was kept, or null (no file, or not readable as what this writes): { since, sums: [[slot, counts]], history }.
function readKept(file, log) {
  if (!file || !existsSync(file)) return null;
  try {
    const f = JSON.parse(gunzipSync(readFileSync(file)).toString('utf8'));
    if (!f || f.v !== 1 || !whole(f.since) || !Array.isArray(f.sums)) throw new Error('not the shape this fetcher writes');
    const sums = f.sums.filter(r => Array.isArray(r) && r.length === 6 && r.every(whole)).map(([slot, ...c]) => [slot, c]);
    let history = null;
    const h = f.history;
    if (h && whole(h.slot) && h.t === h.slot * HISTORY_MS && Array.isArray(h.trains))
      history = { slot: h.slot, trains: h.trains.filter(r => Array.isArray(r) && typeof r[0] === 'string' && [5, 6, 7, 8, 9, 10].every(i => Array.isArray(r[i]))).map(r => historyOf(r, h.t)) };
    return { since: f.since, at: whole(f.at) ? f.at : null, sums, history };
  } catch (e) { log(`history: ${file} not read (${e.message}); starting without it`); return null; }
}

// state: fetcher/state.mjs; shelf: fetcher/files.mjs; endsOf(id) -> a trip's ends or null (the timetable, once there);
// now: the clock at the start.
export function createHistory({ state, shelf, file = null, log = () => {}, endsOf = () => null, now = Date.now() }) {
  let sampledAt = null, historyAt = null;   // the minute last sampled, the slot being gathered
  const daySums = new Map();                // slot -> historyCounts, the last day's (the overview)
  let since = now;                          // from when the day's files are known here without a hole in the knowing
  let saveError = null;
  // (the overview at the first tick when its counts came back from disk: until 2026-12-05 it went out only at the
  // running quarter's end, so a page opened in those up to 15 minutes after a restart got no bars at all; Max saw it
  // after the restart of 2026-12-04 21:28, his yes 2026-12-05)
  let sumDue = false;

  const kept = readKept(file, log);
  if (kept) {
    if (kept.since <= now) since = kept.since;
    for (const [slot, c] of kept.sums) if (historyUntil(slot * HISTORY_MS) >= now && slot < historySlot(now)) daySums.set(slot, c);
    const h = kept.history, cur = historySlot(now);
    if (h && h.slot === cur) {
      state.putHistory(h.slot, h.trains);
      historyAt = h.slot;
      // (the minute sampled last before the stop is not sampled a second time: a train would get two points in it)
      if (kept.at !== null && kept.at <= now) sampledAt = Math.floor(kept.at / HISTORY_EVERY_MS);
      log(`history: the quarter running goes on from before the restart (${h.trains.length} trains kept${kept.at ? `, saved ${Math.round((now - kept.at) / 1000)} s ago` : ''}); ${daySums.size} quarters in the day's overview`);
    } else if (h && h.slot < cur && h.trains.length && !daySums.has(h.slot) && historyUntil(h.slot * HISTORY_MS) >= now) {
      // (ended while the fetcher was stopped: its file was never made; out with what it had, as a slot started midway)
      const f = buildHistory(h.slot, h.trains);
      shelf.put('history', h.slot * HISTORY_MS, f);
      daySums.set(h.slot, historyCounts(f.trains));
      log(`history: the quarter that ended while the fetcher was stopped goes out with what it had (${h.trains.length} trains); ${daySums.size} quarters in the day's overview`);
    } else log(`history: nothing to go on from (the fetcher was stopped for longer); ${daySums.size} quarters in the day's overview`);
    sumDue = daySums.size > 0;
  }

  function save(t, slot) {
    if (!file) return;
    try {
      const body = { v: 1, at: t, since, sums: [...daySums].map(([s, c]) => [s, ...c]), history: buildHistory(slot, state.peekHistory(slot)) };
      writeFileSync(`${file}.tmp`, gzipSync(JSON.stringify(body)));
      renameSync(`${file}.tmp`, file);
      if (saveError) log('history: kept on disk again');
      saveError = null;
    } catch (e) {
      if (e.message !== saveError) log(`history: not kept on disk (${e.message}); a restart now would lose the quarter so far`);
      saveError = e.message;
    }
  }

  return {
    // Called with every live file (fetcher/main.mjs liveTick); does its work once a minute.
    tick(t) {
      // (before the once-a-minute test: the first tick after a restart is often in the minute sampled last before it)
      if (sumDue) {
        sumDue = false;
        for (const s of daySums.keys()) if (historyUntil(s * HISTORY_MS) < t) daySums.delete(s);
        shelf.put('daysum', t, buildDaySum(t, daySums));
      }
      const minute = Math.floor(t / HISTORY_EVERY_MS);
      if (minute === sampledAt) return;
      sampledAt = minute;
      const slot = historySlot(t);
      if (historyAt !== null && slot !== historyAt) {
        const trains = state.takeHistory(historyAt);
        if (trains.length) {
          const f = buildHistory(historyAt, trains);
          shelf.put('history', historyAt * HISTORY_MS, f);
          daySums.set(historyAt, historyCounts(f.trains));
        }
        // (the overview with every slot's end, also one without trains: it says the history goes on; lateKinds watches it)
        for (const s of daySums.keys()) if (historyUntil(s * HISTORY_MS) < t) daySums.delete(s);
        shelf.put('daysum', t, buildDaySum(t, daySums));
        sumDue = false;
      }
      historyAt = slot;
      state.sampleHistory(t, endsOf);
      save(t, slot);
    },
    // The last day's quarters (those that ended a minute ago or more, and not before `since`) and how many of them have
    // no history file: the fetcher was not running for the whole of them (or there was no train at all).
    status(t) {
      // (not the quarter `since` lies in: the very first start may come too late in it for a single sample)
      const last = historySlot(t - 60000) - 1, first = Math.max(historySlot(since) + 1, last - DAY_SLOTS + 1);
      let missing = 0;
      for (let s = first; s <= last; s++) if (!daySums.has(s)) missing++;
      return { quarters: Math.max(0, last - first + 1), missing, since };
    },
    sums: () => new Map(daySums),
  };
}
