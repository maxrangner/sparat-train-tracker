// My trains (Max, 2026-11-22: "Do today only"): a saved trip from one station to another, and the change on the way
// (idea 11, "Will I make my change?"). Pure: the rows come from two whole-day boards (src/trafikverket.js
// fetchStationDay: today's departures at the start, today's arrivals at the end; the same files the board's search
// reads), joined by the train. No lookup per train. Since 2026-12-05 (v1 review r5-3) the two boards reach into the
// next day's first hours (fetchStationDay's over), so the last train that arrives after midnight is found.
//
// A trip: { from: sig, to: sig, via: sig | null }. A row: fetchStationDay's ({ key, number, date, planned, estimated,
// actual, track, canceled, product, to }).

export const MIN_CHANGE_MIN = 3;   // a change needs at least this many minutes (Max's yes to the plan, 2026-11-22)

// When a row happens: its real time once there, else the expected, else the planned.
export const when = r => r.actual ?? r.estimated ?? r.planned;
// Minutes late at a row (0 when not late or not known).
export const lateAt = r => Math.max(0, Math.round((when(r) - r.planned) / 60000));
// The same run of a train in two boards: its public number and its day (a split trip keeps its public number; the
// internal numbers differ between its pieces, src/trip.js).
const runOf = r => `${r.number}/${r.date}`;

// The trains going from A to B today: departures at A whose train arrives at B later. Sorted by departure.
// Each { number, date, dep (A's row), arr (B's row), canceled (either end cancelled) }.
// A train that calls at B more than once (at B, then A, then B again): its arrival is the first one after it leaves A.
// (Until 2026-12-05 only its earliest call at B was kept, and that one being before A, the trip was not found: v1
// review, Codex's point 21.)
export function direct(depA, arrB) {
  const at = new Map();   // a run -> its arrivals at B, earliest first
  for (const r of arrB) if (r.number) { const k = runOf(r), had = at.get(k); if (had) had.push(r); else at.set(k, [r]); }
  for (const list of at.values()) if (list.length > 1) list.sort((x, y) => x.planned - y.planned);
  const out = [];
  for (const d of depA) {
    const a = d.number && at.get(runOf(d))?.find(r => r.planned > d.planned);
    if (a) out.push({ number: d.number, date: d.date, dep: d, arr: a, canceled: d.canceled || a.canceled });
  }
  return out.sort((x, y) => x.dep.planned - y.dep.planned);
}

// The trains still to take at moment now: not yet left A (no real departure), and not a cancelled one whose time has
// passed. The first is "your next train"; a cancelled one ahead stays in the list (crossed out) so its gap shows.
export function ahead(trains, now) {
  return trains.filter(x => !x.dep.actual && !(x.canceled && x.dep.planned < now));
}
// The next train that runs, and the one after it ("If it fails: next is 17:08").
export function nextTwo(trains, now) {
  const run = ahead(trains, now).filter(x => !x.canceled);
  return { next: run[0] ?? null, after: run[1] ?? null };
}

// When a train gets to a row that Trafikverket gives no time for: with neither a real nor an expected time, on a train
// late now (late: its minutes late on the map; null or undefined: not known, not on the map), the planned time plus that
// lateness, a guess: the train card's own rule (src/panel.js whenAt, 'guess', its "≈"). Else when(r). { at, guess }.
export function whenGuess(r, late) {
  if (r.actual == null && r.estimated == null && late > 0) return { at: r.planned + late * 60000, guess: true };
  return { at: when(r), guess: false };
}

// A row as a trip's page shows it: { at: when it happens (whenGuess, with the train's minutes late now), late: its
// minutes after the plan (0 when not late), guess: at is a guess, shown with "≈" }. A cancelled row: its own times, no
// lateness, no guess. (The rest of v1 review r5-4: the change answer was a guess while the train's own row showed the
// planned time and no lateness; the same rule for both, whenGuess.)
export function rowTime(r, late = null) {
  if (r.canceled) return { at: when(r), late: 0, guess: false };
  const w = whenGuess(r, late);
  return { at: w.at, late: Math.max(0, Math.round((w.at - r.planned) / 60000)), guess: w.guess };
}

// A change at C: how it looks for a first train arriving at C (arrC row) and a second leaving C (depC row).
// { minutes: expected minutes between them, lost: under 0 (the second leaves before the first arrives), tight: under
// MIN_CHANGE_MIN, tracks: [arrival track, departure track], guess }.
// lateOf(row) -> the row's train's minutes late now, or null (v1 review r5-4, 2026-12-05): a first train 20 min late
// with no expected time at C was counted from its planned arrival, "8 min to change" in green, while its card counted
// down to 20 minutes later. Its arrival is then whenGuess's, and guess says so: shown with "≈", and never as fine
// (changeLook). Only the arrival: the second train's departure stays at what Trafikverket says (a guess there would
// give minutes that may not be there).
export function change(arrC, depC, lateOf = null) {
  const arr = whenGuess(arrC, lateOf?.(arrC));
  const minutes = Math.round((when(depC) - arr.at) / 60000);
  return { minutes, lost: depC.canceled || arrC.canceled || minutes < 0, tight: minutes < MIN_CHANGE_MIN, tracks: [arrC.track || null, depC.track || null], guess: arr.guess };
}
// How a change is shown: 'lost' (red), 'tight' (yellow) or 'ok' (green). A guess is yellow at best.
export const changeLook = ch => (ch.lost ? 'lost' : ch.tight || ch.guess ? 'tight' : 'ok');

// A pinned change's two rows at its station ("Add my change"; c: { a, b } with each train's public number and its run's
// day): the first train's arrival among arrs, the second's departure among deps; null for one not there.
export function pinnedRows(c, arrs, deps) {
  const of = (rows, x) => rows.find(r => String(r.number) === String(x.number) && r.date === x.date) ?? null;
  return { arr: of(arrs, c.a), dep: of(deps, c.b) };
}
// A change pinned on an earlier day than today (it is kept through the night, src/my-trains.js todayChanges) is over
// once its second train (dep, its departure row) has left: a real departure, or its time over 30 minutes ago with no
// word of it. It is then dropped from Saved (v1 review r5-3: every change of yesterday stood there until 04:00 as "no
// answer"). One pinned today stays, as "Change done". dep not known: never dropped.
export const changePast = (c, dep, today, now) => Boolean(dep) && c.day < today
  && Boolean((dep.actual && dep.actual < now) || when(dep) < now - 30 * 60000);

// The latest moment an answer (fetchStationDay's rows) shows to have been: when the files it came from were made (asOf,
// the fetcher's clock), or, straight from Trafikverket, the newest real time among its rows; 0 when it has neither.
// The real time now is at least this, whatever the phone's own date says: src/my-trains.js forgets old pinned changes
// only by it (the review before version 1, Codex's point 8).
export const answerTime = rows => rows.asOf ?? rows.reduce((latest, r) => (r.actual > latest ? r.actual : latest), 0);

// A trip with a change at C: each first train A → C paired with the first second train C → B leaving at least
// MIN_CHANGE_MIN minutes after the first's expected arrival at C (planned times, so a late first train shows its
// change as tight or lost instead of quietly pairing with a later train). Each { first, second, change, rescue } where
// first and second are direct()'s rows; second is null when no train C → B leaves after it today; rescue, when the
// change is lost: { second, change } with the first later train that works by expected times, or null.
// lateOf: change()'s (the first train's lateness now when its arrival at C has no expected time).
export function withChange(depA, arrC, depC, arrB, lateOf = null) {
  const legs1 = direct(depA, arrC), legs2 = direct(depC, arrB);
  return legs1.map(first => {
    const second = legs2.find(x => !x.canceled && x.dep.planned >= first.arr.planned + MIN_CHANGE_MIN * 60000) ?? null;
    const ch = second ? change(first.arr, second.dep, lateOf) : null;
    // Lost: the first second train that still works by expected times (on 17 Nov's switch fault every change at
    // Hässleholm was lost; the trip page then says which later train to take).
    const arrAt = whenGuess(first.arr, lateOf?.(first.arr)).at;
    const rescue = ch?.lost ? legs2.find(x => !x.canceled && x !== second && when(x.dep) >= arrAt + MIN_CHANGE_MIN * 60000) ?? null : null;
    return { first, second, change: ch, rescue: rescue && { second: rescue, change: change(first.arr, rescue.dep, lateOf) } };
  });
}

// A trip's title for its page ("Lund C → Malmö C"): every space a non-breaking one except those right before or after
// "→", so a long title breaks only at an arrow, never inside a station's name. Written without a look-behind (until
// 2026-12-05 one regular expression with one: Safari 16.2-16.3 cannot read that, and the whole page failed to load on
// those iPhones; v1 review r6-6): a space after an arrow is taken together with its arrow and put back as it was.
export const titleSpaces = s => String(s).replace(/(→?) (?!→)/g, (all, arrow) => (arrow ? all : ' '));

// The line above the search bar for a saved trip: its next train, or null. { number, dep, late, track, to }.
export function lineOf(trains, now) {
  const { next } = nextTwo(trains, now);
  if (!next) return null;
  return { number: next.number, dep: next.dep, late: lateAt(next.dep), track: next.dep.track || null, to: next.arr };
}
