// The day (build plan part 4, 2026-11-22): every train's place at an earlier moment today, from the fetcher's history
// files (src/live-file.js historyRow; read by src/files-source.js history()). Plain JavaScript, no page parts, so Node
// measures it (tools/history-size.mjs) and checks it (tools/history-check.mjs).
//   const day = createDayTrains({ net });   // net: the rail network (src/rail-net.js), or null: straight lines
//   day.add(file)                           // a history file, or a slot of files-source's history() (any order; the
//                                           // same slot twice is ignored)
//   day.at(T)                               // every train on the map at moment T, in the shape src/trains.js placedAt
//                                           // gives, plus what the map shows about it (below)
//   day.trailOf(id, T)                      // where it has been up to T in the files there are: [[lon, lat], ...] lines
//   day.headOf(id, T), day.pointBefore(id, T) // the trail's last piece, drawn every frame (below)
//   day.tailOf(id, T, L, minM)              // its last L ms up to T, for Rewind's trails (below)
// Between two points a train moves from the one to the next, its speed changing gently at each point (along(): since
// 2026-11-29; an even pace before, its speed jumping at each point): along the rails when the network finds
// a way between them no longer than 1.5 times the straight line + 300 m (else straight). Each way is worked out once,
// when a train first needs it, and kept. Before its first point and after its last a train stands at that point; it is
// on the map while a slot says it was (from its first report or sample .. its last sample + one), so a gap with no
// file shows no trains.
import { polyAt } from './rail-net.js';
import { historyOf, HISTORY_EVERY_MS } from './live-file.js';

const R = Math.PI / 180;
const MAX_GAP_MS = 10 * 60 * 1000;   // points further apart: the train stands at the first until the second (no report)
const SNAP_M = 60;
// Rewind's top speed on the screen (Max, 2026-12-02: "yes"; TODO 86: trains without GPS raced at up to 10,000 km/h, their
// report times putting two places 5-15 km apart a minute or less apart; the fastest report ever seen is 206 km/h):
// a piece too fast for it starts earlier (paced(): such a report was timed when it reached Trafikverket, late, so the
// train left the place before earlier than its time says; it still reaches every place at its time, never later); the
// gentle speed change between pieces keeps under it too (along()).
const TOP = 210 / 3.6;           // m/s
const TOP_WAY = 1.3;             // the way along the rails, as long as the straight line times this (it isn't known yet)
// A piece the train's own reports vouch for is left as it is: both points report a speed and the straight line is no
// faster than the higher of them × 1.1 + 10 km/h (a train really at 200 km/h on a straight stretch, by GPS).
const VOUCH = (kmh, a, b) => Number.isFinite(a.speed) && Number.isFinite(b.speed) && kmh <= Math.max(a.speed, b.speed) * 1.1 + 10;
const metres = (a, b) => { const kx = Math.cos(((a.lat + b.lat) / 2) * R); return Math.hypot((b.lon - a.lon) * kx, b.lat - a.lat) * R * 6371000; };
const bearingOf = (a, b) => (Math.atan2((b.lon - a.lon) * Math.cos(((a.lat + b.lat) / 2) * R), b.lat - a.lat) / R + 360) % 360;
// The last index i with list[i][key] <= t (-1: none).
function lastAtOrBefore(list, t, key) {
  let lo = -1, hi = list.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (list[mid][key] <= t) lo = mid; else hi = mid - 1; }
  return lo;
}

export function createDayTrains({ net = null } = {}) {
  const trains = new Map();   // id -> { id, number, brand, start, end, spans: [{ from, until }], points: [...], way: Map(i -> poly | null) }
  const slots = new Set();
  const counts = { ways: 0, straight: 0 };

  // file: a history file ({ t, slot, every, trains }) or one of src/files-source.js history()'s slots ({ slot, t,
  // every, rows }; rows null: a gap, nothing added).
  function add(file) {
    const rows = file?.trains ?? file?.rows;
    if (!rows || slots.has(file.slot)) return;
    slots.add(file.slot);
    for (const row of rows) {
      const h = historyOf(row, file.t);
      let tr = trains.get(h.id);
      if (!tr) trains.set(h.id, tr = { id: h.id, number: h.number, brand: h.brand, start: null, end: null, spans: [], raw: [], points: [], way: new Map(), inSlots: new Set() });
      tr.inSlots.add(file.slot);
      if (h.brand) tr.brand = h.brand;
      tr.start ??= h.start; tr.end ??= h.end;   // (its trip's ends: from files since 2026-11-27)
      // From its first report on (a train is first sampled up to a minute after its report came), until the next sample.
      tr.spans.push({ from: Math.min(h.from, h.points[0]?.time ?? h.from), until: h.until + (file.every ?? HISTORY_EVERY_MS) });
      const last = tr.raw.at(-1)?.time ?? -Infinity;
      tr.raw.push(...h.points);
      if (h.points.length && h.points[0].time <= last) {   // a slot that came out of order: sorted again, repeats out
        tr.raw.sort((a, b) => a.time - b.time);
        tr.raw = tr.raw.filter((p, i, l) => !i || p.time !== l[i - 1].time);
      }
      if (h.points.length) tr.points = paced(tr.raw);
      // (by the end too: two slots of a standing train start at the same old point, and a later slot fetched first
      // sorted before the earlier one, so the train was missing for that slot; the code review of 2026-11-28)
      tr.spans.sort((a, b) => a.from - b.from || a.until - b.until);
    }
  }

  // The points as the train is drawn through them (TOP): each a copy whose time may be moved, t0 its report's time.
  // A piece faster than TOP (by the straight line × TOP_WAY; each piece at least a second) gets its first point moved
  // earlier, from the last piece back, so a point moved makes the piece before it shorter and that one is looked at
  // next: the time comes from where the train stood or ran slower before. Points only move earlier: the train reaches
  // every place at its time or before, never later (until 2026-12-02 evening a point could move later, past the train's
  // last file, and it left the map before its last place: history-check). Not across a gap with no report (MAX_GAP_MS):
  // a point stays a second after the one before such a gap.
  function paced(raw) {
    const pts = raw.map(p => ({ ...p, t0: p.time }));
    for (let i = pts.length - 2; i >= 0; i--) {
      const a = pts[i], b = pts[i + 1];
      if (b.t0 - a.t0 > MAX_GAP_MS) continue;
      const d = metres(a, b), need = Math.max(1000, (d * TOP_WAY / TOP) * 1000);
      if (b.time - a.time >= need) continue;
      if (b.time > a.time && VOUCH((d / (b.time - a.time)) * 3600, a, b)) continue;
      const before = pts[i - 1];
      a.time = b.time - need;
      if (before && a.t0 - before.t0 > MAX_GAP_MS) a.time = Math.max(a.time, before.time + 1000);
    }
    return pts;
  }

  // The way along the rails from point a to point b (kept per train and point), or null: straight.
  // (kept by the two points' report times, not their place in the list: a slot added before the others shifted every
  // index and every way was worked out again; code review 2026-11-28)
  const wayKey = (a, b) => `${a.t0 ?? a.time}|${b.t0 ?? b.time}`;
  function wayOf(tr, i, a, b) {
    const key = wayKey(a, b);
    if (tr.way.has(key)) return tr.way.get(key);
    let poly = null;
    const d = metres(a, b);
    if (net && d > 30) {
      a.snap ??= net.snap(a, a.bearing, SNAP_M) ?? false;
      b.snap ??= net.snap(b, b.bearing, SNAP_M) ?? false;
      const limit = 1.5 * d + 300;
      if (a.snap && b.snap) poly = net.route(a.snap, b.snap, limit);
      if (poly && poly.cum.at(-1) > limit) poly = null;
      // (a way the train couldn't have run in its time, where the straight line could: straight; a short piece whose way
      // went round by another track, 1.8 km straight, 333 km/h on the screen; TOP, 2026-12-02)
      const s = (b.time - a.time) / 1000;
      if (poly && s > 0 && poly.cum.at(-1) / s > TOP && d / s <= TOP) poly = null;
      counts.ways++;
      if (!poly) counts.straight++;
    }
    tr.way.set(key, poly);
    return poly;
  }

  // How far along its way from point k to k + 1 a train is at T (0 .. 1 of the way), and its speed there against the
  // way's even pace (Max, 2026-11-29, question 8: "Smooth it: the speed changes gently"; it changed at once at each point,
  // about once a minute: 173 to 99 km/h in a frame). A cubic between the points (Hermite): at each point the speed is the
  // harmonic mean of the two ways' even paces (0 next to a standing one, and where it stands before or after, at its first
  // or last point or by a gap with no report: it sets off and stops gently; it ran into its trip's end at full speed
  // and stood at once), and the train is at each point exactly at its time. The harmonic
  // mean is at most twice the slower pace, so the train never goes backwards (Fritsch and Carlson: a² + b² <= 9). The
  // paces from the straight lines (the same whether a way along the rails is known yet or not, so a way found later
  // changes no speed). -> { f, r }
  // (along the rails where that way is known: by straight lines a train's speed on the screen changed at each point where
  // its two ways bent differently, about once a train-minute: jitter at ×60 and up, Max 2026-11-30)
  const lengthOf = (tr, a, b) => tr?.way.get(wayKey(a, b))?.cum.at(-1) ?? metres(a, b);
  const pace = (a, b, tr = null) => (b && b.time - a.time <= MAX_GAP_MS && b.time > a.time ? lengthOf(tr, a, b) / ((b.time - a.time) / 1000) : null);
  const meet = (x, y) => (x !== null && x > 0 && y > 0 ? (2 * x * y) / (x + y) : 0);
  function along(tr, k, T) {
    const pts = tr.points, a = pts[k], b = pts[k + 1], u = Math.max(0, Math.min(1, (T - a.time) / (b.time - a.time)));
    // (a piece's paces kept while its point, the list of points and the ways known stay the same: worked out three times
    // a train a frame before, the same each time; the places the same to the last digit, docs/perf-1201/day-exact.mjs)
    let c = tr.along;
    if (!c || c.a !== a || c.pts !== pts || c.n !== pts.length || c.ways !== tr.way.size) {
      const v = pace(a, b, tr), slow = !v || v < 0.5;
      let al = slow ? 0 : meet(k > 0 ? pace(pts[k - 1], a, tr) : null, v) / v, be = slow ? 0 : meet(pace(b, pts[k + 2], tr), v) / v;
      // (under TOP in the middle too: standing before and after, the gentle change peaked at 1.5 times the pace, 211 ->
      // 276 km/h. Then it leaves and arrives faster: both ends at least m, which brings the peak, 1.5 - m / 2 for
      // even ends, down to TOP; a pace over TOP itself is kept even)
      if (!slow && 1.5 * v > TOP) {
        const top = TOP / v;
        let peak = 0;
        for (let u = 0; u <= 1; u += 0.1) peak = Math.max(peak, -6 * u * u + 6 * u + al * (3 * u * u - 4 * u + 1) + be * (3 * u * u - 2 * u));
        if (peak > top) { const m = Math.min(1, Math.max(0, 3 - 2 * top)); al = Math.max(al, m); be = Math.max(be, m); }
      }
      c = tr.along = { a, pts, n: pts.length, ways: tr.way.size, slow, al, be };
    }
    if (c.slow) return { f: u, r: 1 };   // (standing, or creeping by a few metres: as it is)
    const { al, be } = c;
    const u2 = u * u, u3 = u2 * u;
    return { f: -2 * u3 + 3 * u2 + al * (u3 - 2 * u2 + u) + be * (u3 - u2), r: -6 * u2 + 6 * u + al * (3 * u2 - 4 * u + 1) + be * (3 * u2 - 2 * u) };
  }

  // route: false for a train far outside the view (src/day-view.js): straight between its points unless its way along
  // the rails is known already (working out every train's way in a fast play cost a frame each time).
  let deadline = Infinity;   // (at(): the time this call may spend working out ways)
  const ahead = [];          // ([train, point] whose next way to work out with the time left)
  function placeOf(tr, T, route = true) {
    const k = lastAtOrBefore(tr.spans, T, 'from');
    if (k < 0 || T > tr.spans[k].until) return null;
    const pts = tr.points;
    if (!pts.length) return null;
    const i = lastAtOrBefore(pts, T, 'time');
    const a = pts[Math.max(0, i)], b = i >= 0 ? pts[i + 1] : null;
    const base = { id: tr.id, syncing: false, stale: false, extra: 0, number: tr.number, brand: tr.brand ?? null,
      start: tr.start, end: tr.end, speed: a.speed, late: a.late, time: a.t0 ?? a.time };
    if (!b || i < 0 || b.time - a.time > MAX_GAP_MS) {
      return { ...base, lon: a.lon, lat: a.lat, bearing: a.bearing ?? 0, v: 0 };
    }
    const { f, r } = along(tr, i, T), d = metres(a, b);
    const v = (d / ((b.time - a.time) / 1000)) * r;
    // (a way not worked out yet waits for a later frame when this one has spent its time: straight meanwhile)
    const poly = tr.way.has(wayKey(a, b)) ? tr.way.get(wayKey(a, b)) : route && performance.now() < deadline ? wayOf(tr, i, a, b) : null;
    // (the next way, worked out ahead with the time left (at): a way found only once the train was on it put it on the
    // rails from straight in one frame, a sideways snap)
    if (route && pts[i + 2] && !tr.way.has(wayKey(b, pts[i + 2]))) ahead.push([tr, i + 1]);
    if (poly) {
      const p = polyAt(poly, f * poly.cum.at(-1));
      return { ...base, lon: p.lon, lat: p.lat, bearing: p.heading ?? a.bearing ?? 0, v: (poly.cum.at(-1) / ((b.time - a.time) / 1000)) * r };
    }
    return { ...base, lon: a.lon + (b.lon - a.lon) * f, lat: a.lat + (b.lat - a.lat) * f,
      bearing: d > 5 ? bearingOf(a, b) : a.bearing ?? 0, v };
  }

  // Where a train has been up to T (Max, 2026-11-27: "Yes" to the picked train's trip so far): along the rails as it is
  // drawn (each way worked out once, at most budgetMs a call: the rest straight until a later call), a new line after a
  // gap with no report (MAX_GAP_MS), the last piece up to its place at T. -> [[[lon, lat], ...], ...]
  // lines.partial: some way was left straight for want of time (a later call puts it on the rails).
  function trailOf(tr, T, budgetMs) {
    const pts = tr.points, end = lastAtOrBefore(pts, T, 'time'), stop = performance.now() + budgetMs, lines = [];
    // (partial: some way left straight for now; the line waits for it, src/day-view.js trail)
    let cur = [], partial = false;
    const wayFor = (i, a, b) => {
      const k = wayKey(a, b);
      if (tr.way.has(k)) return tr.way.get(k);
      if (performance.now() < stop) return wayOf(tr, i, a, b);
      partial = true;
      return null;
    };
    for (let i = 0; i <= end; i++) {
      const a = pts[i], b = pts[i + 1], last = i === end;
      if (!cur.length) cur.push([a.lon, a.lat]);
      if (!b || b.time - a.time > MAX_GAP_MS) { if (!last) { if (cur.length > 1) lines.push(cur); cur = []; } continue; }
      const poly = wayFor(i, a, b), upTo = last ? along(tr, i, T).f : 1;
      if (poly) {
        const len = poly.cum.at(-1) * upTo;
        for (let k = 1; k < poly.lon.length && poly.cum[k] < len; k++) cur.push([poly.lon[k], poly.lat[k]]);
        if (last) { const p = polyAt(poly, len); cur.push([p.lon, p.lat]); } else cur.push([b.lon, b.lat]);
      } else cur.push([a.lon + (b.lon - a.lon) * upTo, a.lat + (b.lat - a.lat) * upTo]);
    }
    if (cur.length > 1) lines.push(cur);
    lines.partial = partial;
    return lines;
  }

  // The trail's last piece, from the train's point before T to its place at T, drawn as placeOf draws it (Max,
  // 2026-11-28: the line "fills in in large sections leaving gaps behind the trains"): [[lon, lat], ...], or null
  // (before its first point, after a gap with no report). The rest of the trail ends at that point (trailOf with T at
  // its time, worked out again only when the train passes a point).
  function headOf(tr, T) {
    const pts = tr.points, i = lastAtOrBefore(pts, T, 'time'), a = pts[i], b = pts[i + 1];
    if (i < 0 || !b || b.time - a.time > MAX_GAP_MS) return null;
    const f = along(tr, i, T).f, poly = wayOf(tr, i, a, b);
    if (!poly) return [[a.lon, a.lat], [a.lon + (b.lon - a.lon) * f, a.lat + (b.lat - a.lat) * f]];
    const len = poly.cum.at(-1) * f, out = [[a.lon, a.lat]];
    for (let k = 1; k < poly.lon.length && poly.cum[k] < len; k++) out.push([poly.lon[k], poly.lat[k]]);
    const p = polyAt(poly, len);
    out.push([p.lon, p.lat]);
    return out;
  }

  // Its last L ms up to T (Rewind's trails, Max 2026-11-28): one line from its place at T - L (or its first point, or
  // the end of a gap with no report) to its place at T, along the rails as it is drawn (the ways placeOf has; new ones
  // only in at()'s time left), or null when it moved less than minM metres. -> [[lon, lat], ...] (the train's end last)
  // thinDeg (Rewind's trails, src/frame.js): a place closer than thinDeg degrees east and thinDeg × cos(lat) north to the
  // last one kept is left out (half a pixel at the zoom shown; the drawing, src/dots-gl.js, leaves them out anyway): at
  // ×600 a trail held thousands of the rails' points, all made anew in every frame (2026-12-02). The train's own end is
  // always kept; whether it reaches minM counts every place.
  function tailOf(tr, T, L, minM, thinDeg = 0) {
    const pts = tr.points, end = lastAtOrBefore(pts, T, 'time');
    if (end < 0 || !pts[end + 1] || pts[end + 1].time - pts[end].time > MAX_GAP_MS) return null;   // (standing: no tail)
    const from = T - L;
    let i = Math.max(0, lastAtOrBefore(pts, from, 'time'));
    for (let k = end - 1; k >= i; k--) if (pts[k + 1].time - pts[k].time > MAX_GAP_MS) { i = k + 1; break; }   // (after a gap)
    // (each place with the lateness the train had there: the piece from point k on is coloured by point k's lateness,
    // so a trail keeps the colours it was laid in, and its head has the train's own (Max, 2026-12-05: "the trails color
    // represent the lateness when it passed that location. A trail can have multiple colors, and once layed down it
    // shouldnt change"; until then the whole trail took the train's lateness of the moment): out.lates, one a place)
    const out = [], lates = [];
    let late = null;
    let m = 0, lastLon = NaN, lastLat = NaN, keptLon = NaN, keptLat = NaN, skipped = false;
    const thinLat = thinDeg * Math.cos(pts[end].lat * R);
    // (places as numbers: an array is made only for a place kept; at ×600 most are left out by the thinning)
    const put = (lon, lat) => {
      if (lon === lastLon && lat === lastLat) return;
      if (lastLon === lastLon && m < minM) m += metres({ lon: lastLon, lat: lastLat }, { lon, lat });   // (only whether it reaches minM)
      lastLon = lon; lastLat = lat;
      if (thinDeg && out.length && Math.abs(lon - keptLon) < thinDeg && Math.abs(lat - keptLat) < thinLat) { skipped = true; return; }
      skipped = false;
      keptLon = lon; keptLat = lat;
      out.push([lon, lat]); lates.push(late);
    };
    // One piece, from f0 to f1 of the way from point k to k + 1: its places, in order, to add(lon, lat); false when its
    // way along the rails isn't worked out yet (straight meanwhile).
    const piece = (k, f0, f1, add) => {
      const a = pts[k], b = pts[k + 1];
      const w = wayKey(a, b), known = tr.way.has(w), poly = known ? tr.way.get(w) : performance.now() < deadline ? wayOf(tr, k, a, b) : null;
      if (poly) {
        const len = poly.cum.at(-1), l0 = f0 * len, l1 = f1 * len, p0 = polyAt(poly, l0);
        add(p0.lon, p0.lat);
        // (from the first point past l0, found by halving: the same points as walking from the start)
        let v = 1;
        if (l0 > 0) { let lo = 1, hi = poly.cum.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (poly.cum[mid] > l0) hi = mid; else lo = mid + 1; } v = lo; }
        for (; v < poly.lon.length && poly.cum[v] < l1; v++) add(poly.lon[v], poly.lat[v]);
        const p1 = polyAt(poly, l1);
        add(p1.lon, p1.lat);
      } else {
        add(a.lon + (b.lon - a.lon) * f0, a.lat + (b.lat - a.lat) * f0);
        add(a.lon + (b.lon - a.lon) * f1, a.lat + (b.lat - a.lat) * f1);
      }
      return known || tr.way.has(w);
    };
    late = pts[i].late ?? null;
    piece(i, from > pts[i].time ? along(tr, i, from).f : 0, i === end ? along(tr, i, T).f : 1, put);   // (in the same order as ever: the ways worked out in the time left come in the same order)
    // (the whole pieces between its two ends, each kept per train once its way is known, as numbers (lon, lat, lon, ...):
    // only the two ends change from frame to frame, and at ×600 a trail reaches 40 minutes back over many pieces)
    if (tr.tailPieces?.pts !== pts) tr.tailPieces = { pts, m: new Map() };
    const kept = tr.tailPieces.m;
    if (kept.size > end - i + 32) for (const k of kept.keys()) if (k <= i || k >= end) kept.delete(k);   // (only those in use and a few more: a whole day's play kept them all; the review of 2026-12-02)
    for (let k = i + 1; k < end; k++) {
      let nums = kept.get(k);
      if (!nums) { const got = []; if (piece(k, 0, 1, (lon, lat) => got.push(lon, lat))) kept.set(k, got); nums = got; }
      late = pts[k].late ?? null;
      for (let j = 0; j < nums.length; j += 2) put(nums[j], nums[j + 1]);
    }
    late = pts[end].late ?? null;
    if (end > i) piece(end, 0, along(tr, end, T).f, put);
    if (skipped) { out.push([lastLon, lastLat]); lates.push(late); }   // (the train's own end)
    if (!(out.length > 1 && m >= minM)) return null;
    out.lates = lates;
    return out;
  }

  // Does a train lie wholly outside box at T ({ w, e, s, n }): its point before T, the next, and its known way between
  // them all outside? Such a train is not worked out (Rewind: it would be left out of everything drawn; every train in
  // the day's files was worked out in every frame; 2026-12-02). Its way not known: straight between the two (a train
  // whose point before T is outside the near area isn't routed: placeOf, route).
  function farOff(tr, T, box) {
    const pts = tr.points;
    if (!pts.length) return false;
    const i = lastAtOrBefore(pts, T, 'time'), a = pts[Math.max(0, i)], b = i >= 0 ? pts[i + 1] : null;
    let w = a.lon, e = a.lon, s = a.lat, n = a.lat;
    if (b && b.time - a.time <= MAX_GAP_MS) {
      w = Math.min(w, b.lon); e = Math.max(e, b.lon); s = Math.min(s, b.lat); n = Math.max(n, b.lat);
      const poly = tr.way.get(wayKey(a, b));
      if (poly) {
        if (!poly.box) { let pw = Infinity, pe = -Infinity, ps = Infinity, pn = -Infinity; for (let v = 0; v < poly.lon.length; v++) { pw = Math.min(pw, poly.lon[v]); pe = Math.max(pe, poly.lon[v]); ps = Math.min(ps, poly.lat[v]); pn = Math.max(pn, poly.lat[v]); } poly.box = [pw, pe, ps, pn]; }
        w = Math.min(w, poly.box[0]); e = Math.max(e, poly.box[1]); s = Math.min(s, poly.box[2]); n = Math.max(n, poly.box[3]);
      }
    }
    return e < box.w || w > box.e || n < box.s || s > box.n;
  }

  // Is the train's point before T near the view?
  function nearAt(tr, T, near) {
    const i = lastAtOrBefore(tr.points, T, 'time'), p = tr.points[Math.max(0, i)];
    return !p || near(p.lon, p.lat);
  }

  return {
    add,
    // Every train on the map at T: { id, lon, lat, bearing, syncing: false, stale: false, v (m/s), extra: 0 } as
    // src/trains.js placedAt, and number, brand (company), speed (km/h, its report's), late (minutes), time (its
    // report's time). near(lon, lat): only the trains it says yes to are routed along the rails (the others straight,
    // until they come near). budgetMs: at most this long working out new ways along the rails (a fast play reaches a
    // new point of every train in view at once, each minute: 45 ms in one frame at x600); the rest are straight until
    // a later call has the time.
    at(T, { near = null, budgetMs = Infinity } = {}) {
      deadline = performance.now() + budgetMs;
      ahead.length = 0;
      const out = [];
      for (const tr of trains.values()) {
        if (near?.box && farOff(tr, T, near.box)) continue;
        const p = placeOf(tr, T, !near || nearAt(tr, T, near));
        if (p) out.push(p);
      }
      for (const [tr, k] of ahead) { if (performance.now() >= deadline) break; wayOf(tr, k, tr.points[k], tr.points[k + 1]); }
      return out;
    },
    // One train (the picked one, each frame): always along the rails when a way is found, as its trail (headOf) is drawn;
    // at()'s time limit is for the many.
    placeOf(id, T) {
      if (!trains.has(id)) return null;
      const was = deadline;
      deadline = Infinity;
      try { return placeOf(trains.get(id), T); } finally { deadline = was; }
    },
    // Where a train stands when it isn't running at T (the picked one, scrubbed past its trip's end or before its start:
    // Max, 2026-11-29, "Should stick around ... so you can scroll back and still have it selected. Same before"; his
    // pick: its bubble at its end stop): its last point at or before T, else its first; stale (drawn as "no news") and
    // held ('before' or 'after'). null: no points of it.
    heldOf(id, T) {
      const tr = trains.get(id);
      if (!tr?.points.length) return null;
      const i = lastAtOrBefore(tr.points, T, 'time'), a = tr.points[Math.max(0, i)];
      return { id: tr.id, syncing: false, stale: true, held: i < 0 ? 'before' : 'after', extra: 0, number: tr.number, brand: tr.brand ?? null,
        start: tr.start, end: tr.end, speed: 0, late: a.late, time: a.t0 ?? a.time, lon: a.lon, lat: a.lat, bearing: a.bearing ?? 0, v: 0 };
    },
    // Whether the train has a row in that slot's file (Rewind fetches a picked train's earlier slots until one hasn't).
    inSlot: (id, slot) => Boolean(trains.get(id)?.inSlots.has(slot)),
    trailOf: (id, T, { budgetMs = Infinity } = {}) => (trains.has(id) ? trailOf(trains.get(id), T, budgetMs) : []),
    headOf: (id, T) => (trains.has(id) ? headOf(trains.get(id), T) : null),
    // Its trail (the trains at T worked out first by at(): the same ways, and new ones only in the time it left)
    tailOf: (id, T, L, minM = 0, thinDeg = 0) => (trains.has(id) ? tailOf(trains.get(id), T, L, minM, thinDeg) : null),
    // The time of the train's last point at or before T (null: none): its trail up to there changes only when it changes.
    pointBefore(id, T) { const tr = trains.get(id), i = tr ? lastAtOrBefore(tr.points, T, 'time') : -1; return i < 0 ? null : tr.points[i].time; },
    // The points a train is drawn through ({ time (as drawn, TOP may have moved it), t0 (its report's), lon, lat, ... }),
    // for the tools (tools/history-check.mjs).
    pointsOf: id => trains.get(id)?.points ?? [],
    has: slot => slots.has(slot),
    get slots() { return [...slots].sort((a, b) => a - b); },
    get size() { return trains.size; },
    counts,
  };
}
