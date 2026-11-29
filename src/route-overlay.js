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
//   onTimes(id, route): the card's route again with only its times changed (each minute): passed stops, Trafikverket's
//   changes, the way not known again, no new search
//   wayUnknown(id): for its card: { legs: [{ from, to, changed, left, gone }], gone, retimed }
//
// The way not known (TODO 77, 2026-11-28; Max: "I want reality to be clear to the user"): the line is the cheapest
// way along the rails through the places Trafikverket lists, a guess that is almost always right. Where it is known to
// be wrong (src/way-unknown.js: a leg Trafikverket took a stop out of, a leg the train left) it is not drawn: from the
// last place known to be passed (or the train, or the leg's start) to the leg's end a dashed line goes straight
// instead (Max's pick E; Settings -> Debug -> Way not known: along the rails, C).
import { pathOf as straightPath, progressAlong, progressAt } from './path.js';
import { settings } from './settings.js';
import { unknownLegs } from './way-unknown.js';
import { followPath } from './path-follow.js';
import { createPathSearch } from './path-async.js';
import { abroadEnds } from './abroad.js';
import { tripPlaces } from './places-ahead.js';

const PATH_CACHE_N = 5;   // routes kept: reopening a train doesn't search the network again (about 45 ms)
const FOLLOW_MS = 250;    // the line is checked against the train's own way this often
const PROGRESS_MS = 100;  // the travelled part moves on at most this often (it took a fifth of a frame)
const placesKey = places => places.map(p => `${p.sig}${p.stop ? '*' : ''}`).join('>');
// The dashed line's start follows the train in steps of this (it is drawn again then; 15 m until the code review of
// 2026-11-28: at 200 km/h every 0.3 s, each time the line's colours made anew).
const UNKNOWN_MOVE_M = 200;
// The train has left its line: its last reported place over LEFT_M off it, for LEFT_FOR_MS (checked each second).
// Measured with the follow's lost (tools/route-follow-check.mjs --lost): lost alone came for 31 of 589 trains in an hour
// of the morning rush (12 Nov), mostly moments at big stations; over 2 km off as well for 1-3 an hour, up to 35 km off
// (real wrong lines). The report's place, not the follow's lost: a card opened when the train was already far off
// found no way to start from and was never lost (Codex, 2026-11-28).
const LEFT_M = 2000, LEFT_FOR_MS = 30000, LEFT_EVERY_MS = 1000;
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
// The line's places from the card's route: its stops and the passings Trafikverket lists, in order, with a place
// (t: the first planned time there, for src/way-unknown.js).
function placesOf(route, stations) {
  const places = [];
  for (const s of route.stops) {
    // (a trip split over several numbers, a diversion: its cancelled stops are often the old way)
    if (route.pieces > 1 && s.canceled) continue;
    const st = stations.get(s.station);
    if (!st || st.lon === null) continue;
    const prev = places[places.length - 1];
    if (prev && prev.sig === s.station) { prev.stop ||= s.advertised; prev.actual ||= s.actual; continue; }
    places.push({ sig: s.station, lon: st.lon, lat: st.lat, stop: s.advertised, actual: s.actual, t: s.planned, mark: stations.shownAt(st) });
  }
  return places;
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
  const left = new Map();   // trip key -> [{ sig, t }]: the stop its train had passed last when it left its line
  let unknownAt = null;     // the dashed line as last drawn: { key, start }
  let leftCheck = 0, offSince = null;   // the left check's last time; since when the train's report is off its line

  const clear = () => { map.setPath(null); map.setAbroad(null); map.setRouteStations(null); map.setUnknown(null); unknownAt = null; };
  // The legs not known again (shown.places and shown.route as they are now), and the card told
  function relegs() {
    const legs = unknownLegs(shown.places, shown.route?.changed ?? null, left.get(shown.trip) ?? []);
    const key = legs.map(s => `${s.i}-${s.j}`).join(',');
    shown.legs = legs;
    if (key !== shown.legsKey) { shown.legsKey = key; unknownAt = null; }
    panel.wayChanged?.(shown.id);
  }
  // The open train's legs not known, as drawn now on its line. Left out from the last place known to be passed in
  // the leg (its start, or a passed place after it; the train's place on the guessed line says nothing there, Codex
  // 2026-11-28: it coloured rails the train never used as travelled) to the leg's end; the dashed line from the train
  // when it is in the leg (place: as drawn, f: its progress on the line), else from the leg's start.
  function drawUnknown(place, f, force = false) {
    const sp = shown, path = sp?.path;
    if (!sp?.legs?.length || !path?.at || path.coords.length < 2) {
      if (unknownAt) { map.setUnknown(null); unknownAt = null; }
      return;
    }
    const c = path.coords, at = path.at, prog = progressAlong(path), rails = settings.unknownWay === 'rails';
    const list = [];
    let start = null;
    for (const s of sp.legs) {
      let k0 = s.i;
      for (let k = s.i + 1; k < s.j; k++) if (sp.places[k].actual) k0 = k;
      const a = prog[at[k0]], b = prog[at[s.j]];
      if (!(b > a)) continue;
      const inside = Boolean(place) && (sp.places[s.i].actual || f > prog[at[s.i]]);
      const first = !inside ? c[at[k0]] : rails ? pointAt(c, prog, Math.max(a, f)) : [place.lon, place.lat];
      start ??= first;
      const key0 = `${rails}|${list.length}:${a}:${b}`;
      list.push({ a, b, key0, build: () => {
        const coords = [first];
        if (rails) { const from = inside ? Math.max(a, f) : a; for (let k = at[k0]; k <= at[s.j]; k++) if (prog[k] > from) coords.push(c[k]); }
        else coords.push(c[at[s.j]]);
        return coords;
      } });
    }
    const key = list.map(u => u.key0).join(',');
    // (the key and the start first: the points are made only when drawn, rails mode's thousands among them)
    if (!force && unknownAt?.key === key && (!start || (unknownAt.start && metres(start, unknownAt.start) < UNKNOWN_MOVE_M))) return;
    unknownAt = { key, start };
    map.setUnknown(list.length ? list.map(u => ({ a: u.a, b: u.b, coords: u.build() })) : null);
  }
  // Each second: has the train left its line? Its last report over LEFT_M off for LEFT_FOR_MS marks the leg it is in
  // (from the last stop passed, by the stops Trafikverket says are passed and by its place on the line).
  function checkLeft(ts, f) {
    if (ts - leftCheck < LEFT_EVERY_MS || !shown?.places) return;
    leftCheck = ts;
    const rep = trains.get(shown.id);
    if (!rep || !Number.isFinite(rep.lon)) return;
    if (offLine(shown.path, rep) <= LEFT_M) { offSince = null; return; }
    offSince ??= ts;
    if (ts - offSince < LEFT_FOR_MS) return;
    const pl = shown.places, at = shown.path.at, prog = progressAlong(shown.path);
    let p = -1;
    pl.forEach((x, k) => { if (x.stop && (x.actual || (at && prog[at[k]] <= f))) p = k; });
    if (p < 0 || !pl.some((x, k) => k > p && x.stop)) return;
    const list = left.get(shown.trip) ?? [];
    if (list.some(m => m.sig === pl[p].sig && m.t === pl[p].t)) return;
    list.push({ sig: pl[p].sig, t: pl[p].t });
    left.set(shown.trip, list);
    relegs();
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
    // (no slide into a leg not known: the sliding piece would show solid there for its 0.8 s)
    let slide = r.slide;
    if (slide && shown.legs?.length && r.path.at) {
      const prog = progressAlong(r.path);
      if (shown.legs.some(s => prog[r.path.at[s.i]] < slide.b && prog[r.path.at[s.j]] > slide.a)) slide = null;
    }
    map.setPath(r.path, slide);
    if (last?.id === shown.id) last.coords = r.path.coords;   // (the camera's ride: the line as it is now)
    const f = place ? progressAt(r.path, place) : 0;
    if (place) map.setPathProgress(f);
    drawUnknown(place, f, true);
  }
  // The line and the legs not known for a route (onRoute after its search, onTimes without one)
  function showRoute(id, route, places) {
    shown.route = route;
    shown.places = places;
    shown.trip ??= tripKeyOf(id, route);
    relegs();
    const here = placeNow(id);
    let done = 0;
    if (here) done = progressAt(shown.path, here);
    else places.forEach((p, i) => { if (p.actual) done = progressAlong(shown.path)[shown.path.at[i]]; });
    map.setPathProgress(done);
    return { here, done };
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
      const places = placesOf(route, stations);
      if (places.length < 2) return;
      // Shown once the camera has come to the train (a search on the page's own thread made the glide jump); searched
      // meanwhile on its own thread where there is one. (The key with the last passed place when that is a passing:
      // the turn rule there, path.js PASS_TURN_M, makes another way of the same places; Codex, 2026-11-28.)
      const lastPassed = places.findLastIndex(p => p.actual);
      const key = `${placesKey(places)}|${places[lastPassed]?.stop === false ? lastPassed : ''}`;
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
            offSince = null;
            last = { id, coords: shown.path.coords, sigs: new Set(places.map(p => p.sig)) };
            panel.placesReady(id);
          }
        }
        const { here, done } = showRoute(id, route, places);
        map.setPath(shown.path);
        drawUnknown(here, done, true);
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
        const f = progressAt(shown.path, sel);   // (once a tick: the line's colours, the left check, the dashed start)
        map.setPathProgress(f);
        checkLeft(ts, f);
        drawUnknown(sel, f);
      }
    },
    // The card's route each minute when only its times changed (src/panel.js): the passed stops and Trafikverket's
    // changes taken in, the legs not known again (until 2026-11-28 only a new shape of the trip did that, so a leg stayed
    // after the train had passed its end; the code review of TODO 77). A new last passed passing searches again (onRoute).
    onTimes(id, route) {
      if (shown?.id !== id || !shown.route) return;
      const places = placesOf(route, stations);
      if (placesKey(places) !== placesKey(shown.places)) { this.onRoute(id, route); return; }
      const lastPassed = places.findLastIndex(p => p.actual);
      if (places[lastPassed]?.stop === false && `${placesKey(places)}|${lastPassed}` !== shown.key) { this.onRoute(id, route); return; }
      const { here, done } = showRoute(id, route, places);
      drawUnknown(here, done, true);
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
      // (not along a leg not known: the camera would glide along the hidden guess; the plain glide then, TODO 77)
      if (!to || last?.id !== trainId || !last.sigs.has(sig) || (shown?.id === trainId && shown.legs?.length)) return null;
      const cam = map.camera();
      return map.ride(along(last.coords, cam, to), rideZoom(cam.z));
    },
    pathOf: id => (shown?.id === id ? shown.path : null),
    // (route: the card's, for when its line isn't drawn yet: the legs worked out from it at once, the same rule)
    wayUnknown(id, route = null) {
      const ready = shown?.id === id && shown.places && (!route || route === shown.route);
      const r = ready ? shown.route : route;
      if (!r) return null;
      const places = ready ? shown.places : placesOf(r, stations);
      const legs = ready ? shown.legs ?? [] : unknownLegs(places, r.changed ?? null, left.get(tripKeyOf(id, r)) ?? []);
      const ch = r.changed ?? null;
      return { legs: legs.map(s => ({ from: places[s.i].sig, to: places[s.j].sig, changed: s.why.changed, left: s.why.left, gone: s.gone })),
        gone: (ch?.gone ?? []).map(g => g.sig), retimed: Boolean(ch?.retimed) };
    },
    placesAhead(id, route, stops) {
      const sp = shown?.id === id && shown.base ? shown : null;
      const here = sp ? placeNow(id) : null;
      // (the legs not known, on the timetable's line: no places worked out there; TODO 77)
      const prog = sp ? progressAlong(sp.base) : null;
      const unknown = sp ? (sp.legs ?? []).map(s => [prog[sp.base.at[s.i]], prog[sp.base.at[s.j]]]) : [];
      return tripPlaces(route, stops, sp?.base ?? null, sp?.places ?? null, stations.all, here ? progressAt(sp.base, here) : null, undefined, unknown);
    },
  };
}
