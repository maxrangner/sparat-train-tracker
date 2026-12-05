// Rewind's timeline labels (Max, 2026-11-27, "Yes" to "Day and hours on the timeline"): with 24 hours rolling the
// ribbon crosses midnight, so midnight gets a line and its label says "Today", the start says "Yesterday" when the
// ribbon begins on the day before, and the hours in between come every 1, 2, 3, 4 or 6 hours, as many as fit (at least
// MIN_GAP px apart; on a phone a day gets one every 3 hours). Pure (no page): tools/history-check.mjs checks it.
// At the clock changes (tools/dates-check.mjs): "Yesterday" stands where yesterday starts, and the autumn's two 02
// hours are told apart (hourName).
//   ticksFor(t0, t1, width, { yesterday, today, now }) -> { ticks: [{ x, text, kind: 'hour' | 'today' | 'yesterday' |
//     'now' }], midnight: x of the midnight line or null }   (t0, t1: the ribbon's span in ms; x in px from its left)
import { hhmm, swedishDay, midnightOf, addDays } from './clock.js';

const HOUR = 3600000;
const MIN_GAP = 34;       // px between two hour labels
const END_ROOM = 34;      // px kept clear of "now" at the right end
const START_ROOM = 40;    // px kept clear of "Yesterday" at the left end
const CHAR_PX = 7;        // about a letter's width in the labels (11 px, bold): two day words never on top of each other
const WORD_GAP = 6;       // px at least between "Yesterday" and "Today", and "Today" and "now"

// An hour's name by the Swedish clock: "14"; in the autumn night when the clock goes back, the two hours that are
// both 02 are "02A" (the first, summer time) and "02B" (the second). at: any moment in the hour. (The review before
// version 1, Codex's point 20: both were "02" on the ribbon, and the day graph's first one said "02–02".)
export function hourName(at) {
  const h = hhmm(at).slice(0, 2);
  return hhmm(at + HOUR).slice(0, 2) === h ? `${h}A` : hhmm(at - HOUR).slice(0, 2) === h ? `${h}B` : h;
}
// An hour's span for the day graph (src/stats-page.js): "14–15", the day's last "23–24", on the 25-hour day "02A–02B"
// and "02B–03", on the 23-hour day "01–03" (the clock's own jump). start: the hour's first moment.
export function hourRange(start) {
  const end = hourName(start + HOUR);
  return `${hourName(start)}–${end === '00' ? '24' : end}`;
}

export function ticksFor(t0, t1, width, words) {
  const span = Math.max(1, t1 - t0), x = at => ((at - t0) / span) * width;
  const hours = span / HOUR, step = [1, 2, 3, 4, 6].find(k => (width / hours) * k >= MIN_GAP) ?? 6;
  const day = swedishDay(t1), mid = midnightOf(day), crosses = mid > t0 && mid < t1;
  // Where yesterday starts on the ribbon: its left end, but in the first hour after the 23-hour day (Monday 30 Mar 2026,
  // 00:00 to 01:00) 24 hours back is Saturday 23:00 to 24:00, and the word stood on Saturday (the review before version
  // 1, Codex's point 20): then at yesterday's own midnight, some px in.
  const xy = crosses ? Math.max(0, x(midnightOf(addDays(day, -1)))) : 0;
  const ticks = [];
  // (Max, 2026-11-28, his picture: midnight just after the start printed "Igår" and "Idag" on top of each other. Then
  // "Yesterday" goes, the line and "Today" say it; "Today" close to "now" loses its word, the line stays.)
  const xm = crosses ? x(mid) : null, half = String(words.today).length * CHAR_PX / 2;
  const todayLeft = xm !== null && xm < 10 ? xm : (xm ?? 0) - half;   // (under 10 px it starts at the line: src/day-view.js)
  const todayRight = xm !== null && xm < 10 ? xm + 2 * half : (xm ?? 0) + half;
  const yesterday = crosses && todayLeft >= xy + String(words.yesterday).length * CHAR_PX + WORD_GAP;
  const today = crosses && todayRight <= width - String(words.now).length * CHAR_PX - WORD_GAP;
  if (yesterday) ticks.push({ x: xy, text: words.yesterday, kind: 'yesterday' });
  // (an hour's label, centred on its mark, clear of the whole word: "Yesterday" is longer than START_ROOM, and at 11:16
  // "15" stood on top of it; Max's question 7 of 2026-11-29)
  const startRoom = Math.max(START_ROOM, String(words.yesterday).length * CHAR_PX + WORD_GAP + CHAR_PX);
  for (let at = Math.ceil(t0 / HOUR) * HOUR; at < t1; at += HOUR) {
    const xa = x(at), hh = Number(hhmm(at).slice(0, 2));
    if (crosses && at === mid) { if (today) ticks.push({ x: xa, text: words.today, kind: 'today' }); continue; }
    if (hh % step) continue;
    if (xa > width - END_ROOM || (yesterday && xa < xy + startRoom)) continue;
    if (crosses && Math.abs(xa - x(mid)) < MIN_GAP) continue;   // (clear of "Today")
    // (the second 02 of the autumn night stands one hour after the first: where an hour is narrower than MIN_GAP the
    // two would touch, so it is left out there and "02A" alone says which one the mark is)
    const text = hourName(at), last = ticks[ticks.length - 1];
    if (text.endsWith('B') && last?.kind === 'hour' && xa - last.x < MIN_GAP) continue;
    ticks.push({ x: xa, text, kind: 'hour' });
  }
  ticks.push({ x: width, text: words.now, kind: 'now' });
  return { ticks, midnight: crosses ? x(mid) : null };
}
