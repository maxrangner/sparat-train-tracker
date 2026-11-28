// Which legs of the open train's line are not known (TODO 77, 2026-11-28; Max: "I want reality to be clear to the
// user"). The line ahead is the cheapest way along the rails through the places Trafikverket lists (ahead only the
// stops), a guess that is almost always right. A leg (from one stop the trip has now to the next) is not known when:
//   - Trafikverket took a stop out of the trip and moved its times (src/trip.js planChanges: retimed), and the stop's
//     old planned time falls in that leg (by the old times where a place has one): the line there would be the usual
//     way. A stop taken out without times moved is a stop skipped on the same way: no leg (the card still says it);
//   - the train left the line in that leg (left: the stop it had passed last then; src/route-overlay.js decides).
// Each leg ends at a stop Trafikverket lists: when it lists a new one (Nässjö at 09:39), the unknown part shrinks to
// the leg the removed stop or the train is in, the same rule for every train (Max's pick, 2026-11-28: "Krymper, båda").
// A leg whose end stop is passed is known again.
// Pure (no page): tools/way-check.mjs runs it minute by minute over a recording.
//
// places: [{ sig, stop, actual, t }] (t: the place's planned time, ms; in trip order, as the line's places);
// changed: planChanges' answer or null; left: [{ sig, t }].
// -> [{ i, j, why: { changed, left }, gone: [sigs] }]: place indices of each unknown leg's two stops, in order.
const NEAR_T = 2 * 3600000;   // a left mark finds its stop by name and a planned time within this (a trip passing it twice)

export function unknownLegs(places, changed, left = []) {
  const stops = [];
  places.forEach((p, k) => { if (p.stop) stops.push(k); });
  const legs = [];
  for (let n = 1; n < stops.length; n++) legs.push({ i: stops[n - 1], j: stops[n] });
  const out = new Map();
  const add = (leg, why, gone = null) => {
    let s = out.get(leg.i);
    if (!s) out.set(leg.i, s = { i: leg.i, j: leg.j, why: { changed: false, left: false }, gone: [] });
    s.why[why] = true;
    if (gone && !s.gone.includes(gone)) s.gone.push(gone);
  };
  if (changed?.retimed) {
    // (a place's old time: its deleted row's where it has one, else today's)
    const oldOf = k => changed.old.find(o => o.sig === places[k].sig)?.t ?? places[k].t;
    for (const g of changed.gone) {
      const leg = legs.find(l => {
        const a = oldOf(l.i), b = oldOf(l.j);
        return Number.isFinite(a) && Number.isFinite(b) && g.t > Math.min(a, b) && g.t < Math.max(a, b);
      });
      if (leg) add(leg, 'changed', g.sig);
    }
  }
  for (const m of left) {
    let best = null;
    for (const l of legs) {
      const p = places[l.i];
      if (p.sig !== m.sig) continue;
      const d = Number.isFinite(p.t) && Number.isFinite(m.t) ? Math.abs(p.t - m.t) : 0;
      if (d <= NEAR_T && (!best || d < best.d)) best = { l, d };
    }
    if (best) add(best.l, 'left');
  }
  return [...out.values()].filter(s => !places[s.j].actual).sort((x, y) => x.i - y.i);
}
