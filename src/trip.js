// One trip from the pieces Trafikverket splits it into (2026-11-15, VR 2047: a diversion gave the same public number
// three internal numbers, 2047 Stockholm C → Herrljunga, 12015 Herrljunga → Fristad, 12016 only Göteborg C; the card
// showed one stop). Measured 13–15 Nov: 470–560 public numbers a day have several internal numbers, mostly planned
// (Öresundståg at the border, Pågatågen, Västtågen); a few are different trains with the same number (384: Vy
// Göteborg → Oslo and SJ Malmö → Stockholm; 7960 / 7961 there and back), which must stay apart.
// Pure (no page, no network), so node can check it: tools/split-check.mjs.

const HOUR = 60 * 60000, SURE_GAP = 8 * HOUR, REORDER_MIN = 3, EARLY_MIN = 30, TWIN_MIN = 15;
// What the number search asks for each row (src/trafikverket.js fetchTrainsByNumber; from files the same rows):
// enough for tripsOf.
export const NUMBER_FIELDS = ['AdvertisedTrainIdent', 'OperationalTrainNumber', 'ScheduledDepartureDateTime',
  'AdvertisedTimeAtLocation', 'Deleted', 'FromLocation', 'ToLocation', 'ProductInformation'];
const first = list => list?.[0]?.LocationName ?? null;

// The pieces (one per internal number) of these rows, in the order first seen; Deleted rows are dropped.
function piecesOf(rows) {
  const byOp = new Map();
  rows.forEach((a, index) => {
    if (a.Deleted) return;
    const op = String(a.OperationalTrainNumber);
    let p = byOp.get(op);
    if (!p) byOp.set(op, p = { op, rows: [], t0: Infinity, t1: -Infinity, from: null, to: null, product: null, day: null });
    p.rows.push({ a, index });
    const t = Date.parse(a.AdvertisedTimeAtLocation);
    if (Number.isFinite(t)) { p.t0 = Math.min(p.t0, t); p.t1 = Math.max(p.t1, t); }
    p.from ??= first(a.FromLocation);
    p.to ??= first(a.ToLocation);
    p.product ??= a.ProductInformation?.[0]?.Description ?? null;
    p.day ??= a.ScheduledDepartureDateTime ?? null;
  });
  return byOp;
}

// The pieces that make one trip with `start`, among `pieces` (start included), in order of planned time.
function grow(pieces, start) {
  // What the joined trip is known to be (from, to, product): the start piece's, filled in by pieces joined later.
  const ref = { from: start.from, to: start.to, product: start.product };
  const joined = [start];
  const near = p => joined.some(j => Math.max(p.t0 - j.t1, j.t0 - p.t1) <= HOUR);
  let added = true;
  while (added) {
    added = false;
    for (const p of pieces) {
      if (joined.includes(p)) continue;
      const fields = ['from', 'to', 'product'];
      if (fields.some(f => p[f] && ref[f] && p[f] !== ref[f])) continue;   // a different train with the same number
      // Every field known on both sides and the same: one trip, however far apart in time (449: Göteborg C moved to
      // its own number, 1 h 40 min after the rest). Otherwise only next to a piece already joined.
      // But not a day apart: Öresundståg 1165 Karlskrona -> København, 19 Nov, the last minutes of the run before
      // (Hyllie 00:42) and the evening's run (Karlskrona 21:48) were one trip. Measured 2026-11-29, all recordings:
      // pieces of one trip at most 3.3 h apart (VR 2023's detour, 28 Nov), the two wrong ones 20.7 and 21.1 h.
      const sure = fields.every(f => p[f] && ref[f]) && joined.some(j => Math.max(p.t0 - j.t1, j.t0 - p.t1) <= SURE_GAP);
      if (!sure && !near(p)) continue;
      joined.push(p);
      for (const f of fields) ref[f] ??= p[f];
      added = true;
    }
  }
  return joined.sort((x, y) => x.t0 - y.t0);
}

// The trips among the rows of one public number on one day (the number search, one row per trip; Max 2026-11-16,
// "2047" listed three times): each starts from its earliest piece not yet in a trip (its "anchor") and joins as
// joinPieces does. -> [{ operational (the anchor's), day (its ScheduledDepartureDateTime), ops (every piece, in trip
// order), from, to, product }], earliest first.
export function tripsOf(rows) {
  const left = [...piecesOf(rows).values()];
  const trips = [];
  while (left.length) {
    const anchor = left.reduce((a, p) => (p.t0 < a.t0 ? p : a));
    const joined = grow(left, anchor);
    for (const p of joined) left.splice(left.indexOf(p), 1);
    trips.push({ operational: anchor.op, day: anchor.day, ops: joined.map(p => p.op), end: Math.max(...joined.map(p => p.t1)),
      from: joined.map(p => p.from).find(Boolean) ?? null, to: joined.map(p => p.to).findLast(Boolean) ?? null,
      product: joined.map(p => p.product).find(Boolean) ?? null, t0: anchor.t0 });
  }
  return trips.sort((a, b) => a.t0 - b.t0).map(({ t0, ...trip }) => ({ ...trip, start: t0 }));   // start, end: planned (ms)
}

// One piece's rows ({ a, t: planned ms }, in planned order) in the order the train really came (2026-11-29). A late
// train's plan can be made anew for the places it passes but not for its stops: night train 344 (28 Nov, 3.5 h late)
// had Peberholm .. Höör planned between Nässjö and Linköping, and its line ran Nässjö -> Malmö -> Linköping.
// The rows passed form the longest chain, in planned order, whose times go forward (a step back of up to REORDER_MIN:
// the times are whole minutes and a little off); those keep their order. A passed row outside the chain moves to its
// time only where that puts it beside its own station's other row in the chain, its arrival or departure, within
// TWIN_MIN (344's Lund arrival 07:58 beside Lund's departure 08:01); else it is a report not the train's and stays
// (Pågatåg 1706, 28 Nov: Oxie "passed" 91 min late, the train on time from the next place on; 1711 at Helsingborg,
// arrival and departure both late). A row with no planned time goes to its time (Krösatåg 28805 19 Nov: Kalmar södra,
// passed 11:29, was first). Rows not passed keep their place: their estimate, else the plan moved by the lateness
// before, never before the row before. Times not the train's are left out: a cancelled stop's (Pågatåg 1506, 28 Nov:
// Triangeln cancelled, "passed" an hour after it was due), a passing over EARLY_MIN before its plan (VR 2046, 27 Nov:
// Alingsås "passed" 11:49, planned 18:00; 344's at most 16 min early), a passed row's estimate (left over).
// On a train that runs as planned nothing moves. Measured over every recording: docs/data.md ("The order of a trip").
function realOrder(run) {
  const n = run.length, MIN = 60000;
  const passed = run.map(({ a, t }) => {
    const was = a.Canceled === true ? NaN : Date.parse(a.TimeAtLocation ?? '');
    return Number.isFinite(was) && (!Number.isFinite(t) || was >= t - EARLY_MIN * MIN) ? was : NaN;
  });
  // The chain (longest; on a tie the earliest-planned), over the passed rows that have a plan.
  const P = [...run.keys()].filter(i => Number.isFinite(passed[i]) && Number.isFinite(run[i].t));
  const len = P.map(() => 1), from = P.map(() => -1);
  for (let x = 0; x < P.length; x++) {
    for (let y = 0; y < x; y++) {
      if (len[y] + 1 > len[x] && passed[P[x]] >= passed[P[y]] - REORDER_MIN * MIN) { len[x] = len[y] + 1; from[x] = y; }
    }
  }
  const chain = new Set();
  for (let x = len.reduce((b, l, i) => (l > len[b] ? i : b), 0); x >= 0 && P.length; x = from[x]) chain.add(P[x]);
  // (beside: the chain's row just before or just after where its time puts it)
  const sig = i => run[i].a.LocationSignature, links = [...chain].sort((x, y) => x - y);
  const linkAt = []; links.forEach((k, j) => { linkAt[j] = Math.max(passed[k], linkAt[j - 1] ?? -Infinity); });
  const moves = (i) => {
    if (chain.has(i) || !Number.isFinite(passed[i])) return false;
    if (!Number.isFinite(run[i].t)) return true;
    let j = 0;
    while (j < links.length && (linkAt[j] < passed[i] || (linkAt[j] === passed[i] && links[j] < i))) j++;
    return [links[j - 1], links[j]].some(k => k !== undefined && sig(k) === sig(i) && Math.abs(passed[k] - passed[i]) <= TWIN_MIN * MIN);
  };

  const lastLink = links.at(-1) ?? -1, latest = linkAt.at(-1) ?? -Infinity;
  let chainAt = -Infinity, last = -Infinity, late = 0;
  const keyed = run.map((r, at) => {
    if (moves(at)) return { r, when: passed[at], at };
    let when;
    if (chain.has(at)) {
      when = chainAt = Math.max(passed[at], chainAt);
      late = when - r.t;
    } else if (Number.isFinite(passed[at])) {
      when = last;   // passed, its time not believed: where the plan has it
    } else {
      const est = r.a.Canceled === true || r.a.TimeAtLocation ? NaN : Date.parse(r.a.EstimatedTimeAtLocation ?? '');
      // (planned before places already passed, no report: where the plan has it, unless its estimate is still ahead
      // of the train; Vy 99 24 Nov: Vietas expected 16:12, Låktatjåkka passed 16:09)
      if (at < lastLink && !(est > latest)) { last = when = last; return { r, when, at }; }
      if (Number.isFinite(est) && Number.isFinite(r.t)) late = est - r.t;
      when = Math.max(Number.isFinite(est) ? est : Number.isFinite(r.t) ? r.t + late : last, last);
    }
    last = when;
    return { r, when, at };
  });
  return n < 2 ? run : keyed.sort((x, y) => x.when - y.when || x.at - y.at).map(k => k.r);
}

// rows: TrainAnnouncement rows of one public number on one day (any internal numbers; Deleted ones are dropped).
// operational: the internal number of the piece that was tapped.
// -> { rows (in trip order), pieces (how many were joined), ops (their internal numbers), from, to } or null when the
// tapped piece has no rows.
export function joinPieces(rows, operational) {
  const byOp = piecesOf(rows);
  const tapped = byOp.get(String(operational));
  if (!tapped) return null;
  // In order of planned time; at the same minute the earlier piece first, then each piece's own order.
  const joined = grow([...byOp.values()], tapped);
  const order = new Map(joined.map((p, i) => [p, i]));
  const all = joined.flatMap(p => p.rows.map(r => ({ ...r, piece: order.get(p), t: Date.parse(r.a.AdvertisedTimeAtLocation) })));
  all.sort((x, y) => (Number.isFinite(x.t) && Number.isFinite(y.t) && x.t !== y.t ? x.t - y.t : 0)
    || x.piece - y.piece || x.index - y.index);
  // Then each run of one piece's rows in the order the train really came (pieces keep their planned order: Öresundståg
  // 1061, 14 Nov, Eslöv -> Malmö C 30 min late, then on time from Malmö C under its other number).
  for (let i = 0, j; i < all.length; i = j) {
    for (j = i + 1; j < all.length && all[j].piece === all[i].piece;) j++;
    all.splice(i, j - i, ...realOrder(all.slice(i, j)));
  }

  // Where two pieces meet, the same station and the same event can come twice: keep one, the one that tells most.

  // Where two pieces meet, the same station and the same event can come twice: keep one, the one that tells most.
  const tells = a => (a.TimeAtLocation ? 2 : 0) + (a.EstimatedTimeAtLocation ? 1 : 0);
  const out = [];
  for (const r of all) {
    const last = out.at(-1);
    if (last && last.piece !== r.piece && last.a.LocationSignature === r.a.LocationSignature
      && last.a.ActivityType === r.a.ActivityType) {
      if (tells(r.a) >= tells(last.a)) out[out.length - 1] = r;
      continue;
    }
    out.push(r);
  }
  return {
    rows: out.map(r => r.a),
    pieces: joined.length,
    ops: joined.map(p => p.op),
    from: joined.map(p => p.from).find(Boolean) ?? null,
    to: joined.map(p => p.to).findLast(Boolean) ?? null,
  };
}

// Where the trip no longer runs as planned (TODO 77, 2026-11-28): a stop Trafikverket took out of it, a row marked
// Deleted (asked with includedeletedobjects). VR 2021 and 2023 Stockholm C -> Alingsås lost Skövde the day before (27 Nov
// 12:51 UTC) and ran via Nässjö and Falköping, which Trafikverket listed only on the morning itself; until then the
// line ahead was the usual way, drawn with confidence. Trafikverket keeps a deleted row only about 25 hours (measured
// 2026-11-28, deletions an hour at a time back 34 hours: none older), so this says it only of changes made that late;
// src/route-overlay.js also marks a stretch where the train itself left the line.
// rows: the number's rows, Deleted ones too; trip: joinPieces' answer for them.
// -> { gone: [{ sig, t }], old: [{ sig, t }], retimed } (null: no deleted stop of the trip):
//   gone: stops taken out that the trip no longer has (t: their old planned time, ms);
//   old: a stop it still has but at another time (its old planned time, from the place's deleted row);
//   retimed: some stop moved RETIMED_MS or more (VR 2021: Alingsås +99 min, 2023: Herrljunga +120): the trip runs
//   another way, not the same way past a stop it no longer calls at (Codex, 2026-11-28: a skipped stop and a detour
//   look the same otherwise).
// src/route-overlay.js puts each gone stop in the leg (between two stops the trip has now) its old time falls in.
// A deleted row is the trip's when it has one of its internal numbers or none (Skövde's rows had none), is planned
// within TRIP_SLACK_MS of its times, and has its company and its ends where it names them (two trains with one public
// number, 384: Vy Göteborg -> Oslo and SJ Malmö -> Stockholm, stay apart; the code review of 2026-11-28).
const TRIP_SLACK_MS = 3 * HOUR, RETIMED_MS = 10 * 60000;
export function planChanges(rows, trip) {
  if (!trip?.rows.length) return null;
  const t = a => Date.parse(a.AdvertisedTimeAtLocation);
  const live = trip.rows.filter(a => Number.isFinite(t(a)));
  if (!live.length) return null;
  const here = new Set(live.map(a => a.LocationSignature));
  const t0 = Math.min(...live.map(t)) - TRIP_SLACK_MS, t1 = Math.max(...live.map(t)) + TRIP_SLACK_MS;
  const ops = new Set(trip.ops), product = live.find(a => a.ProductInformation?.[0])?.ProductInformation[0].Description ?? null;
  const same = (list, v) => !v || !list?.[0]?.LocationName || list[0].LocationName === v;
  const ofTrip = rows.filter(a => a.Deleted && a.Advertised && Number.isFinite(t(a)) && t(a) >= t0 && t(a) <= t1
    && (a.OperationalTrainNumber == null || ops.has(String(a.OperationalTrainNumber)))
    && (!product || !a.ProductInformation?.[0] || a.ProductInformation[0].Description === product)
    && same(a.FromLocation, trip.from) && same(a.ToLocation, trip.to));
  if (!ofTrip.length) return null;
  const gone = [], old = [];
  let retimed = false;
  for (const a of ofTrip) {
    const sig = a.LocationSignature;
    if (!here.has(sig)) { if (!gone.some(g => g.sig === sig)) gone.push({ sig, t: t(a) }); continue; }
    old.push({ sig, t: t(a) });
    // (moved: the same place and event today, planned at another time)
    const now = live.find(b => b.LocationSignature === sig && b.ActivityType === a.ActivityType && b.Advertised);
    if (now && Math.abs(t(now) - t(a)) >= RETIMED_MS) retimed = true;
  }
  return { gone, old, retimed };
}
