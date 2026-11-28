// The open train's line on the map: its whole route, the part travelled darker, the leg abroad dashed, the stops'
// names in pills. The way over the rail network is searched on a thread of its own (src/path-async.js), the last few
// kept; once drawn the line follows the train itself (src/path-follow.js).
//
// createRouteOverlay({ map, panel, trains, stations, net, netReady, netUrl, placeNow, drawnAt }) ->
//   onSelect(id), onRoute(id, route): the card's (src/panel.js) selection and its route
//   handover(from, to): the open trip goes on under its next internal number (its line stays)
//   tick(ts, sel): each frame, the open train as drawn (sel): its line follows it, its progress moves on
//   keep(), release(): while a train's page is covered its line stays (the camera may ride it to a station on it)
//   clearUnlessOpen(): no card open: the line goes; pageOnTop(kind): a page came on top (only a train's and a
//   station's keep the line; a trip's keeps its stations' names)
//   ride(trainId, sig, to): the camera rides the train's last line to `to` when it passes sig (a Promise), else null
//   pathOf(id), placesAhead(id, route, stops): for the card's numbers and its "All places"
//   wayUnknown(id): the open train's stretches whose way is not known, for its card ([{ why, from, to, gone }])
//
// The way not known (TODO 77, 2026-11-28; Max: "the best, clearest, most dynamic system that doesn't lie"): the line
// is the cheapest way along the rails through the places Trafikverket lists (ahead only the stops), a guess that is
// almost always right. It is not drawn where it is known to be wrong: where Trafikverket took a stop out of the trip
// (route.changed, src/trip.js changedStretches), and where the train itself left the line with no way back onto it
// (src/path-follow.js lost; kept for the trip until it passes that stretch's end, through new stops and new numbers).
// There, from the train (or the stretch's start) to the stretch's end, a dashed line goes straight through each
// known stop (Max's pick E; Settings -> Debug -> Way not known: along the rails, C).
import { pathOf as straightPath, progressAlong, progressAt } from './path.js';
import { settings } from './settings.js';
import { followPath } from './path-follow.js';
import { createPathSearch } from './path-async.js';
import { abroadEnds } from './abroad.js';
import { tripPlaces } from './places-ahead.js';

const PATH_CACHE_N = 5;   // routes kept: reopening a train doesn't search the network again (about 45 ms)
const FOLLOW_MS = 250;    // the line is checked against the train's own way this often
const PROGRESS_MS = 100;  // the travelled part moves on at most this often (it took a fifth of a frame)
const placesKey = places => places.map(p => `${p.sig}${p.stop ? '*' : ''}`).join('>');
const UNKNOWN_MOVE_M = 15;
// The train has left its line for real: its follow is lost (no way back onto the line found) and it is over LEFT_M
// off it. Lost alone came for 31 of 589 trains in an hour of the morning rush (12 Nov), mostly for moments at big
// stations (Lund, Stockholm C, Hässleholm); over 2 km off as well for 1 (tools/route-follow-check.mjs --lost).
const LEFT_M = 2000;   // the dashed line's start follows the train in steps of this (it is drawn again then)
const R = Math.PI / 180;
const metres = (a, b) => Math.hypot((b[0] - a[0]) * Math.cos(a[1] * R), b[1] - a[1]) * R * 6371000;
// The point of a line (coords, prog: progressAlong) at line progress f.
function pointAt(c, prog, f) {
  let k = 1;
  while (k < c.length - 1 && prog[k] < f) k++;
  const u = prog[k] > prog[k - 1] ? Math.max(0, Math.min(1, (f - prog[k - 1]) / (prog[k] - prog[k - 1]))) : 1;
  return [c[k - 1][0] + (c[k][0] - c[k - 1][0]) * u, c[k - 1][1] + (c[k][1] - c[k - 1][1]) * u];
}
// How far a place ({ lon, lat }) is from a line (metres, roughly: to its nearest point).
function offLine(path, p) {
  const c = path.coords, kx = Math.cos(p.lat * R);
  let best = Infinity;
  for (let k = 1; k < c.length; k++) {
    const ax = (c[k - 1][0] - p.lon) * kx, ay = c[k - 1][1] - p.lat, dx = (c[k][0] - c[k - 1][0]) * kx, dy = c[k][1] - c[k - 1][1];
    const L = dx * dx + dy * dy, f = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
    best = Math.min(best, Math.hypot(ax + f * dx, ay + f * dy));
  }
  return best * R * 6371000;
}
// A trip's own key, the same under each of its internal numbers: its first piece's number and its day.
const tripKeyOf = (id, route) => `${route.ops?.[0] ?? String(id).split('/')[0]}|${String(id).split('/')[1] ?? ''}`;
// The stretches (place indices i < j) not known: Trafikverket's changes and where the train left (left: [{ from, to }]),
// each from its first place to the first of its end after it, overlapping ones as one; none whose end is passed.
function stretchesOf(places, route, left) {
  const list = [];
  const add = (s, why) => {
    const i = places.findIndex(p => p.sig === s.from), j = i < 0 ? -1 : places.findIndex((p, k) => k > i && p.sig === s.to);
    if (i >= 0 && j >= 0 && !places[j].actual) list.push({ i, j, why, from: s.from, to: s.to, gone: s.gone ?? [] });
  };
  for (const s of route.changed ?? []) add(s, 'changed');
  for (const s of left ?? []) add(s, 'left');
  list.sort((x, y) => x.i - y.i);
  const out = [];
  for (const s of list) {
    const o = out.at(-1);
    if (o && s.i < o.j) { if (s.j > o.j) { o.j = s.j; o.to = s.to; } o.gone.push(...s.gone.filter(g => !o.gone.includes(g))); }
    else out.push({ ...s, gone: [...s.gone] });
  }
  return out;
}
const whenIdle = cb => (window.requestIdleCallback ? window.requestIdleCallback(cb, { timeout: 500 }) : setTimeout(cb, 50));

// The camera's ride along a line ([[lon, lat]]) from one place to another: the line's points between them.
const mx = lon => (lon + 180) / 360, my = lat => (1 - Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) / Math.PI) / 2;
function pieceOf(c, p) {
  const x = mx(p.lon), y = my(p.lat);
  let best = 0, bd = Infinity;
  for (let i = 0; i < c.length - 1; i++) {
    const ax = mx(c[i][0]), ay = my(c[i][1]), dx = mx(c[i + 1][0]) - ax, dy = my(c[i + 1][1]) - ay, l = dx * dx + dy * dy;
    const f = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l)) : 0, d = (ax + dx * f - x) ** 2 + (ay + dy * f - y) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}
function along(c, from, to) {
  const a = pieceOf(c, from), b = pieceOf(c, to), pts = [from];
  if (a < b) for (let k = a + 1; k <= b; k++) pts.push({ lon: c[k][0], lat: c[k][1] });
  else if (a > b) for (let k = a; k > b; k--) pts.push({ lon: c[k][0], lat: c[k][1] });
  pts.push(to);
  return pts;
}
const rideZoom = z => Math.min(14, Math.max(z, 12.5));

export function createRouteOverlay({ map, panel, trains, stations, net, netReady, netUrl, placeNow, drawnAt }) {
  let searchPath = null;
  netReady.then((n) => { if (n) searchPath = createPathSearch(netUrl, net); });
  const cache = new Map();
  let shown = null;   // { id, path, places, key, follow, base }: the open train's line (base: as drawn from the timetable)
  let last = null;    // { id, coords, sigs }: the line as last drawn, kept after its page is covered (the camera's ride)
  let kept = false;   // a train's page is being covered: its line stays
  let lastFollow = 0, lastProgress = 0, fullAsked = false;
  let handedTo = null;   // the open train's trip just went on under this internal number: its card reopens, the line stays
  const left = new Map();   // trip key -> [{ from, to }]: where its train left its line (kept for the page's life)
  let unknownAt = null;     // the dashed line as last drawn: { key, start }

  const clear = () => { map.setPath(null); map.setAbroad(null); map.setRouteStations(null); map.setUnknown(null); unknownAt = null; };
  // The open train's stretches not known, as drawn now on its line: from the train (place: as drawn; when it is in
  // the stretch or has left the line) or the stretch's start, to its end.
  function drawUnknown(place, force = false) {
    const sp = shown, path = sp?.path;
    if (!sp?.stretches?.length || !path?.at || path.coords.length < 2) {
      if (unknownAt) { map.setUnknown(null); unknownAt = null; }
      return;
    }
    const c = path.coords, at = path.at, prog = progressAlong(path), rails = settings.unknownWay === 'rails';
    const f = place ? progressAt(path, place) : 0, off = Boolean(sp.follow?.lost);
    const list = [];
    let start = null;
    for (const s of sp.stretches) {
      const a = prog[at[s.i]], b = prog[at[s.j]];
      if (!(b > a) || f >= b) continue;
      const inside = place && (f > a || off), from = inside ? Math.max(a, f) : a;
      const first = !inside ? c[at[s.i]] : rails ? pointAt(c, prog, from) : [place.lon, place.lat];
      start ??= first;
      const coords = [first];
      if (rails) { for (let k = at[s.i]; k <= at[s.j]; k++) if (prog[k] > from) coords.push(c[k]); }
      else {
        for (let k = s.i + 1; k < s.j; k++) if (sp.places[k].stop && prog[at[k]] > from) coords.push(c[at[k]]);
        coords.push(c[at[s.j]]);
      }
      list.push({ a, b, coords });
    }
    const key = `${rails}|${list.map(u => `${u.a}:${u.b}:${u.coords.length}`).join(',')}`;
    if (!force && unknownAt?.key === key && (!start || (unknownAt.start && metres(start, unknownAt.start) < UNKNOWN_MOVE_M))) return;
    unknownAt = { key, start };
    map.setUnknown(list.length ? list : null);
  }
  // The train left its line with no way back (the follow is lost): from the last stop it passed to the next one ahead,
  // its way is not known, for the rest of the trip (until it passes there).
  function markLeft(place) {
    const pl = shown.places;
    let p = 0;
    pl.forEach((x, k) => { if (x.actual && x.stop) p = k; });
    const q = pl.findIndex((x, k) => k > p && x.stop && !x.actual);
    if (q < 0) return;
    const list = left.get(shown.trip) ?? [];
    if (!list.some(s => s.from === pl[p].sig && s.to === pl[q].sig)) list.push({ from: pl[p].sig, to: pl[q].sig });
    left.set(shown.trip, list);
    shown.stretches = stretchesOf(pl, shown.route, list);
    drawUnknown(place, true);
    panel.wayChanged?.(shown.id);   // (the card says it: wayUnknown)
  }
  async function cachedPath(places) {
    if (!net()) return straightPath(places, net());   // (no network yet: straight lines, not kept)
    // (with the last passed place: the turn rule there (path.js PASS_TURN_M) makes another way of the same places)
    const key = `${placesKey(places)}|${places.findLastIndex(p => p.actual)}`;
    let path = cache.get(key);
    if (path) cache.delete(key);
    else path = await searchPath(places, { reversals: stations.reversals() });
    cache.set(key, path);   // (the newest last)
    if (cache.size > PATH_CACHE_N) cache.delete(cache.keys().next().value);
    return path;
  }
  function showFollowed(r, place) {
    shown.path = r.path;
    // (no slide into a stretch not known: the sliding piece would show solid there for its 0.8 s)
    let slide = r.slide;
    if (slide && shown.stretches?.length && r.path.at) {
      const prog = progressAlong(r.path), f = place ? progressAt(r.path, place) : 0;
      if (shown.stretches.some(s => Math.max(prog[r.path.at[s.i]], f) < slide.b && prog[r.path.at[s.j]] > slide.a)) slide = null;
    }
    map.setPath(r.path, slide);
    if (place) map.setPathProgress(progressAt(r.path, place));
    drawUnknown(place, true);
  }

  return {
    // The trip goes on under another internal number (VR 2023 at Nässjö, 23007 -> 23006, 2026-11-28; the film's fixture:
    // 2021 at Nässjö, 23001 -> 23002, tools/handover-fixture.mjs; src/pages/train.js
    // handover): the line is the same trip's, so it stays as drawn while the card closes and reopens for the new number
    // and follows the new number (before, tools/film.mjs 'train number change': the whole line showed as not yet travelled
    // until the new card's route came, and it was drawn again).
    handover(from, to) {
      if (shown?.id === from) { shown.id = to; handedTo = to; }
      if (last?.id === from) last.id = to;
    },
    onSelect(id) {
      if (handedTo !== null && (id === null || id === handedTo)) { if (id) handedTo = null; return; }
      handedTo = null;
      if (shown && shown.id !== id) { shown = null; if (!kept) clear(); }
      else if (!kept) map.setRouteStations(null);   // (the new train's come with its route)
    },
    onRoute(id, route) {
      const places = [];
      for (const s of route.stops) {
        // (a trip split over several numbers, a diversion: its cancelled stops are often the old way)
        if (route.pieces > 1 && s.canceled) continue;
        const st = stations.get(s.station);
        if (!st || st.lon === null) continue;
        const prev = places[places.length - 1];
        if (prev && prev.sig === s.station) { prev.stop ||= s.advertised; prev.actual ||= s.actual; continue; }
        places.push({ sig: s.station, lon: st.lon, lat: st.lat, stop: s.advertised, actual: s.actual, mark: stations.shownAt(st) });
      }
      if (places.length < 2) return;
      // Shown once the camera has come to the train (a search on the page's own thread made the glide jump); searched
      // meanwhile on its own thread where there is one.
      const key = placesKey(places);
      const same = () => shown?.id === id && shown.key === key && shown.follow;
      const early = net() && searchPath?.offThread() && !same() ? cachedPath(places) : null;
      map.whenSettled().then(async () => {
        if (panel.openId !== id) return;   // closed, or another train opened meanwhile
        // (the same trip again: the line as it stands, not the timetable's again, which would jump)
        if (!same()) {
          const base = await (early ?? cachedPath(places));
          if (panel.openId !== id) return;
          if (!same()) {
            const follow = net() ? followPath(base, places, net(), { reversals: stations.reversals() }) : null;
            shown = { id, path: follow?.update(trains.wayOf(id), performance.now())?.path ?? base, places, key, follow, base: net() ? base : null };
            shown.trip = tripKeyOf(id, route);
            last = { id, coords: shown.path.coords, sigs: new Set(places.map(p => p.sig)) };
            panel.placesReady(id);
          }
        }
        // (the stretches not known again with each route: its changes, its stops and passings now)
        shown.route = route;
        shown.trip ??= tripKeyOf(id, route);
        shown.stretches = stretchesOf(places, route, left.get(shown.trip));
        panel.wayChanged?.(id);
        const here = placeNow(id);
        let done = 0;
        if (here) done = progressAt(shown.path, here);
        else places.forEach((p, i) => { if (p.actual) done = progressAlong(shown.path)[shown.path.at[i]]; });
        map.setPathProgress(done);
        map.setPath(shown.path);
        drawUnknown(here, true);
        map.setRouteStations(places.filter(p => p.stop).map(p => p.sig));
        // The leg abroad: dashed from the path's Swedish end to the foreign station (none when the border stop is cancelled).
        const ends = abroadEnds(route, stations.get), c = shown.path.coords;
        map.setAbroad([ends.from, ends.to].filter(e => e && !e.cut && e.lon !== null && c.length).map(e => ({ ...e,
          coords: e.dir === 'to' ? [c.at(-1), [e.lon, e.lat]] : [[e.lon, e.lat], c[0]] })));
        if (!trains.get(id)) map.fitPath(shown.path);   // not on the map: all of it in view
      });
    },
    tick(ts, sel) {
      const follow = sel && shown?.id === sel.id ? shown.follow : null;
      if (follow && ts - lastFollow >= FOLLOW_MS) {
        lastFollow = ts;
        const r = follow.update(trains.wayOf(sel.id), ts);
        if (r) showFollowed(r, sel);
        else if (follow.wantsFull && !fullAsked) {
          // (the rare full re-route of the way ahead, tens of ms, waits for a quiet moment)
          fullAsked = true;
          whenIdle(() => {
            fullAsked = false;
            if (shown?.follow !== follow) return;
            const r2 = follow.full(trains.wayOf(shown.id), performance.now());
            if (r2) showFollowed(r2, drawnAt(shown.id));
          });
        }
      }
      if (sel && shown?.id === sel.id && ts - lastProgress >= PROGRESS_MS) {
        lastProgress = ts;
        map.setPathProgress(progressAt(shown.path, sel));
        if (shown.follow?.lost && shown.places && !shown.leftMarked && offLine(shown.path, sel) > LEFT_M) { shown.leftMarked = true; markLeft(sel); }
        drawUnknown(sel);
      }
    },
    keep() { kept = true; },
    release() { kept = false; },
    clearUnlessOpen() { if (!panel.openId) clear(); },
    pageOnTop(kind) {
      if (panel.openId) return;
      if (kind === 'trip') { map.setPath(null); map.setAbroad(null); map.setUnknown(null); unknownAt = null; }
      else if (kind !== 'train' && kind !== 'station') clear();
    },
    ride(trainId, sig, to) {
      if (!to || last?.id !== trainId || !last.sigs.has(sig)) return null;
      const cam = map.camera();
      return map.ride(along(last.coords, cam, to), rideZoom(cam.z));
    },
    pathOf: id => (shown?.id === id ? shown.path : null),
    wayUnknown: id => (shown?.id === id ? (shown.stretches ?? []).map(({ why, from, to, gone }) => ({ why, from, to, gone })) : []),
    placesAhead(id, route, stops) {
      const sp = shown?.id === id && shown.base ? shown : null;
      const here = sp ? placeNow(id) : null;
      return tripPlaces(route, stops, sp?.base ?? null, sp?.places ?? null, stations.all, here ? progressAt(sp.base, here) : null);
    },
  };
}
