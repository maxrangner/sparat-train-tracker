// The next stop of a trip, one rule for the card (panel.js), its "i" page (train-info.js) and the ride page (ride.js;
// standing at a station it names the stop after: rideNext there).
// A stop's moment: its departure, but its arrival where only the departure is cancelled (a train cut short ends there:
// Trafikverket cancels the departure there, not the arrival; 35 such stops in the 17, 21 and 24 Nov routes, 1373 at
// Malmö C on 17 Nov. It was taken for a cancelled stop: "Arrived" on the way there, the stop crossed out; the code review of 2026-11-28).
export const momentOf = s => (s.dep?.canceled && s.arr && !s.arr.canceled ? s.arr : s.dep ?? s.arr);

// The next stop: the first after the last stop with a reported time that has no time itself and isn't cancelled.
// A cancelled stop never gets a time (1141 on 13 Nov, Ronneby cancelled, Max's note); nor, now and then, a stop the
// train did pass: "Arriving now" at Djurås on train 47 (17 Nov) while it was reported at Borlänge C, 5–7 of every 100
// started trips in four recordings (the review before version 1, 2026-12-04). So a later stop with a time means the
// ones before it are passed. Standing at the last reported stop (arrived, not left): that stop. -1: none left (arrived,
// or every stop cancelled: see wholeCancelled).
export function nextOf(stops) {
  let from = 0;
  for (let i = stops.length - 1; i >= 0; i--) if (stops[i].arr?.actual || stops[i].dep?.actual) { from = i; break; }
  for (let i = from; i < stops.length; i++) {
    const m = momentOf(stops[i]);
    if (!m.actual && !m.canceled) return i;
  }
  return -1;
}

// Every stop cancelled and none passed: the trip is cancelled as a whole ("Arrived" before; one such trip in each of two
// recordings, the review before version 1).
export const wholeCancelled = stops => stops.length > 0 && stops.every(s => momentOf(s).canceled && !s.arr?.actual && !s.dep?.actual);

// The same for a route's own rows (one per arrival or departure): the index of the next row. (ride.js read them so
// until 2026-12-05: standing at a station, the next row was that station's own departure; it uses the card's stops now.)
export function nextRow(rows) {
  let from = 0;
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i].actual) { from = i; break; }
  for (let i = from; i < rows.length; i++) if (!rows[i].actual && !rows[i].canceled) return i;
  return -1;
}
