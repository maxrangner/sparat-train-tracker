// The replay's rules and limits (tools/check.mjs holds the recordings to them). In a file of their own since
// 2026-11-21, so that an edit to check.mjs itself (a new screen check, say) doesn't start the replay: a change here does.

// Rules (must be 0) and limits, from the numbers measured 2026-11-11/12, with some room.
export const CHECKS = [
  ['pastStop', v => v === 0, 'a coasting train passed an unconfirmed planned stop (must be 0)'],
  ['movedAfterStanding', v => v === 0, 'a train moved on after standing still with its GPS quiet (must be 0)'],
  ['frozenPct', v => v <= 1.5, 'moving trains drawn standing more than 1.5 % of the time'],
  ['lag90S', v => v <= 10, '90 % of moments further than 10 s of travel from the truth'],
  // Real stops (an actual arrival and departure) the drawn train passed without standing 5 s: 19-21 % before the
  // dwell rule, 16-18 % after (2026-11-12).
  // (no "v === null ||" in these two since 2026-12-05: a number that came back empty is judged by unmeasured below,
  // and a limit is asked only about a number)
  ['dwellThroughPct', v => v <= 22, 'over 22 % of real stops drawn driving through'],
  ['offTrack99M', v => v <= 1, '99 % of drawn trains further than 1 m from a track'],
  // U-turns drawn beyond the data's own (2026-11-12, after ignoring re-sent old positions: 216, 215 and 181 in the
  // hour-long rush recordings, from 220, 222 and 184): must not grow again.
  // Drawn moving against the real train, both moving, 3 s or more (2026-11-12: 1, 5 and 1 in the rush recordings).
  ['wrongWay', v => v <= 10, 'more than 10 times drawn against the real train'],
  ['extraTurnBacks', v => v <= 250, 'more than 250 U-turns drawn beyond the data’s own'],
];
// A recording with accepted numbers in tools/baseline.json is held to its own numbers instead (the limits above
// are for hour-long weekday recordings; counts grow with length and traffic): it fails when one gets worse by more
// than its margin. The must-be-0 rules and the track limit stay as above. node tools/check.mjs --rebaseline replays
// and writes the numbers as they are now (only when a change is accepted; say why in docs/movement.md).
export const MARGINS = {
  frozenPct: [b => b + 0.2, 'moving trains drawn standing'],
  lag90S: [b => b + 1, '90 % of moments within (s of travel)'],
  // Since 2026-11-21 a stop counts within 300 m of the station point or of its measured stopping place.
  dwellThroughPct: [b => b + 2, 'real stops drawn driving through (%)'],
  wrongWay: [b => b + 2, 'drawn against the real train'],
  // Drawn onto another track before the next report (tools/lib/branch.mjs; since 2026-11-14).
  wrongBranch: [b => b + Math.max(3, Math.round(0.2 * b)), 'drawn onto a wrong branch'],
  extraTurnBacks: [b => b + Math.max(5, Math.round(0.1 * b)), 'U-turns drawn beyond the data’s own'],
  // Drawn U-turns with no real turn of the same train within 90 s (since 2026-11-21, TODO 4; the real direction
  // judged over 20 m moved, so a standing train's GPS wobble at a terminus no longer hides or makes a turn).
  unmatchedTurnBacks: [b => b + Math.max(5, Math.round(0.15 * b)), 'U-turns drawn with no real turn within 90 s'],
  // Trains seen only at fixed places, drawn standing at real stops: median metres from where trains really stand
  // (public/stop-places.json; since 2026-11-14, point 5 B: 186 -> 23 m in the morning rush).
  standNoGpsMedM: [b => b + Math.max(10, Math.round(0.3 * b)), 'trains without GPS standing at stops, median m from the stopping place'],
};
export const ALWAYS = new Set(['pastStop', 'movedAfterStanding', 'offTrack99M']);

// A number that came back empty (v1 review r9-7). tools/motion-check.mjs writes null for a number it had nothing to
// measure on (a share of 0 moments, a median of no stands), and until 2026-12-05 null was skipped here and in
// check.mjs: a replay that matched no train at all, or a change in src/trains.js that left "seen only at fixed places"
// on no train, passed with "frozen null %". Now every number a recording is held to must be a number. The only ones
// that may be empty are named here, each with when:
export const MAY_BE_EMPTY = {
  // (both need the real stops, which come from the recording's timetable: tools/motion-check.mjs realStops)
  dwellThroughPct: 'no real stop (an actual arrival and departure) in the replay: a recording without its timetable',
  standNoGpsMedM: 'no stand at a measured stopping place by a train seen only at fixed places: a recording without its timetable',
};
// ...and only for a recording where that is so: one whose accepted numbers (tools/baseline.json) hold null for it
// (today the first recording, 11 Nov 17:46, positions only), or, with no accepted number to go by, one with no
// timetable file. A recording with an accepted number must give a number again. Never empty, whatever the recording:
// the must-be-0 counts and the other counts (0 is a number), the frozen share and the lag (no moving train matched:
// nothing was measured), the distance to a track (no train drawn, or public/rail-net.json not there).
// Returns the empty ones that may not be, as [measure, null, why]; b: the recording's accepted numbers, if any.
export function unmeasured(r, b, hasTimetable) {
  const held = b ? [...ALWAYS, ...Object.keys(MARGINS)] : CHECKS.map(([k]) => k);
  const out = [];
  for (const k of held) {
    if (Number.isFinite(r[k])) continue;
    const accepted = b?.[k];
    if (k in MAY_BE_EMPTY && (accepted !== undefined ? accepted === null : !hasTimetable)) continue;
    const why = !(k in MAY_BE_EMPTY) ? 'this one can never be empty'
      : accepted !== undefined ? `this recording has an accepted number for it (${accepted})`
      : 'this recording has its timetable, so there are stops to measure it on';
    out.push([k, null, `no measurement: ${k} came back empty (${r[k]}); ${why}. The replay measured nothing for it (no train matched, a file not read, a name changed?)`]);
  }
  return out;
}
// A replay's numbers judged: what is wrong, as [measure, , why] (empty: it passes), and whether --rebaseline must
// refuse them (a must-be-0 rule or the track limit fails, or a number is missing: an empty number is never accepted
// over a number; if a recording rightly lost a measure, set it to null in tools/baseline.json by hand and say why
// in docs/movement.md). With accepted numbers (b): the must-be-0 rules and the track limit, then each number against
// its own accepted value; without: the limits above.
export function judge(r, b, hasTimetable) {
  const num = k => Number.isFinite(r[k]);
  const empty = unmeasured(r, b, hasTimetable);
  const must = CHECKS.filter(([k, ok]) => ALWAYS.has(k) && num(k) && !ok(r[k]));
  const rest = b
    ? Object.entries(MARGINS).filter(([k, [lim]]) => num(k) && b[k] !== null && b[k] !== undefined && r[k] > lim(b[k]))
      .map(([k, [lim, what]]) => [k, null, `${what}: ${r[k]}, accepted ${b[k]} (limit ${Number(lim(b[k]).toFixed(2))})`])
    : CHECKS.filter(([k, ok]) => !ALWAYS.has(k) && num(k) && !ok(r[k]));
  return { bad: [...empty, ...must, ...rest], refuse: empty.length + must.length > 0 };
}

// The open train's line follows the train (src/path-follow.js; Max, 2026-11-19: "avoid a line flipping back and
// forth"): in the first FOLLOW_MIN minutes of each recording every train is opened; the drawn train is on its line at
// least FOLLOW_ON % of the time, and the line goes back to a way it just left at most FOLLOW_FLIPS times a train-hour
// (2026-11-20, first 10 minutes: 99.0-99.2 % and 0.07-0.23 in the rushes, the late evening and Saturday; the night
// 97.5 %: trains parked after their trip on sidings the rail data joins to their route's end only kilometres round,
// 7877 north of Stockholm C and 496 at Göteborg C, the line can't reach them).
export const FOLLOW_MIN = 10, FOLLOW_ON = 97, FOLLOW_FLIPS = 1.5;
