// Drawing: one clock per frame. Each frame every train's simulation is brought to one moment (the map's delay ago),
// once; the camera, the 3D trains and the open train's marker all use those same places, so nothing creeps against
// anything else. Every train is worked out only when the dots are due (map.trainsEvery: as often as a movement can be
// seen at this zoom); between, only the open train moves on (trains.placedOne). The dots go through the map's worker,
// only those in or near the view (a moving map as a still one; a train a move brings into view at once). At an earlier moment (The day, src/day-view.js) the trains come from the day's history.
//
// createFrame({ trains, lateness, map, panel, filter, settings, route, places, reportOf, day, lateOf, drawDelay, now }) ->
//   all (every train), drawn (those drawn: all, or those the filter shows, and the open one), byId,
//   placeNow(id), invalidate(fresh) (the dots at once; fresh: every train worked out again), light(fn) (only these
//   trains, while a group's page or the lateness bar's colour is open), start()
import { label, lateClass } from './lateness.js';
import { minutesText } from './tag.js';
import { sunAt, altitude, HORIZON } from './sun.js';

const DAY_MOVED_MS = 0;       // The day's moment moved: its trains drawn in every frame (Max, 2026-11-30: "Most trains also
                              // jitter when moving, at and above x60": at most 30 times a second they moved every second
                              // frame, every fourth on a 120 Hz screen); before: at most 30 times a second, and in every frame while
                              // the camera follows a picked train (Max, 2026-11-28: "When following one train, other trains
                              // moving are often jittery": they stood still every other frame while the camera moved on)
// (counted in frames, not ms since the last: at 60 Hz the frames come 16.7 ms apart, give or take, so "33 ms since" was met
// after two frames or after three by chance, and the trains moved in uneven steps, standing still a frame now and then:
// Max's PC, 2026-11-29, "In rewind with the camera stationary, some trains stutter when moving"; tools/rewind-probe.mjs.
// Now every n-th frame, n the frames in 33 ms by the frames' own measured length: every second at 60 Hz, every fourth at
// 120, each one when the screen draws 30 or fewer a second.)
const DAY_STILL_MS = 250;     // ...else as the live map's, at most 4 times a second
const DAY_LIVE_MS = 1000;     // the live trains under The day: worked out once a second (Home, the search)
const DAY_SUN_MS = 150;       // the sun's line with The day's moment

export function createFrame({ trains, lateness, map, panel, filter, settings, route, places, reportOf, day, lateOf, drawDelay, now }) {
  let all = [], drawn = [], byId = new Map();
  let lastDraw = 0, lightTest = null;
  let dayDrawn = null, liveAllAt = 0, sunDrawnAt = 0;
  let dayById = new Map();   // The day's trains as last drawn (id -> place)
  let trailShown = null;     // the picked train's trip so far as on the map (Rewind)
  let headShown = false;     // ... and its last piece up to the train, drawn every frame
  let headAt = null;         // ... as of this moment
  let tailsShown = false;    // Rewind's trails on the map

  // The sun's line (Settings → Day and night): night where the sun is below the horizon; its place once a minute.
  let sunMinute = null, sunPlace = null;
  const sunFor = (T) => { const m = Math.floor(T / 60000); if (m !== sunMinute) { sunMinute = m; sunPlace = sunAt(T); } return sunPlace; };
  const nightAt = (x, sun) => (sun && altitude(x.lat, x.lon, sun) < HORIZON ? 1 : 0);
  const legendKey = x => (x.stale ? 'unknown' : lateClass(lateOf(x.id)));   // a train's lateness as the filter knows it

  // A dot's label: catching up with its data »» (the map's font has no ⏩); silent for 2 minutes, grey and faded.
  const propsFor = (r, sim) => {
    const m = lateness.get(r.id)?.minutes, syncing = sim?.syncing && !sim.stale;
    return { label: label(r.number, m) + (syncing ? ' »»' : ''), late: lateClass(m), stale: Boolean(sim?.stale),
      company: lateness.brand(r.id) ?? '',
      // (the far-out labels' parts, written like the bubbles: "2311 +1 min"; on time just "2311")
      num: String(r.number), mins: m === null || m === undefined || m === 0 ? '' : minutesText(m),
      rest: syncing ? ' »»' : '', night: sim?.night ? 1 : 0 };
  };
  // A train at an earlier moment (src/day-trains.js): its own number, company and lateness then.
  const pastProps = x => ({ label: label(x.number, x.late ?? undefined), late: lateClass(x.late), stale: Boolean(x.held), held: x.held ? 1 : 0, company: x.brand ?? '',
    num: String(x.number), mins: x.late === null || x.late === undefined || x.late === 0 ? '' : minutesText(x.late), rest: '', night: x.night ? 1 : 0 });
  const point = (x, properties) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [x.lon, x.lat] }, properties: { id: x.id, bearing: x.bearing, ...properties } });

  let framePeriod = 1000 / 60, lastFrameTs = null, frameNo = 0, drawnFrame = -Infinity, liveFrame = -Infinity;   // (the frames' length, measured)
  // The live trains in and near the view to the map (its dots, labels and bubbles), and which they were.
  let sentIds = new Set(), nearFrame = -Infinity;
  function sendNear(near) {
    const features = [];
    sentIds = new Set();
    for (const x of drawn) {
      const r = near(x.lon, x.lat) && reportOf(x.id);
      if (r) { features.push(point(x, propsFor(r, x))); sentIds.add(x.id); }
    }
    map.setTrains({ type: 'FeatureCollection', features }, { stillRule: true });
  }
  function dayFrame(ts, view) {
    view.tick(ts);
    const T = view.moment;
    if (T === null) return;   // (a play just came to its end: live from the next frame)
    if (ts - liveAllAt > DAY_LIVE_MS) {
      liveAllAt = ts;
      all = places(now() - drawDelay).map(x => ({ ...x, brand: lateness.brand(x.id) }));
      byId = new Map(all.map(x => [x.id, x]));
    }
    const moved = T !== dayDrawn, followed = moved && view.picked && map.following;
    // (paused, trails drawing back: as often as when it moves, so they draw back smoothly; src/day-view.js tailMs)
    const every = Math.max(1, Math.round(DAY_MOVED_MS / framePeriod));
    // (paused, close in, the camera moving: in every frame too, so a pan shows the models at once; only those near the view
    // are worked out since 2026-12-02, src/day-trains.js farOff; the review of 2026-12-02)
    const panClose = !moved && map.moving && map.modelsShown;
    if (moved || view.tailsFading || panClose ? followed || panClose || frameNo - drawnFrame >= every : ts - lastDraw >= Math.max(DAY_STILL_MS, map.trainsEvery())) {
      lastDraw = ts; drawnFrame = frameNo;
      dayDrawn = T;
      const near = map.nearView(), sun = settings.dayNight ? sunFor(T) : null, features = [];
      drawn = [];
      dayById = new Map();
      for (const x of view.at(T, near)) {
        dayById.set(x.id, x);
        const hidden = filter.active && !filter.shows(x.brand, x.late === null || x.late === undefined ? 'unknown' : lateClass(x.late));
        if (hidden && x.id !== view.picked) continue;
        x.night = nightAt(x, sun);
        // (the picked train the filter hides: its model grey and see-through, no dot or label of its own; its ring and
        // bubble stay. Max, 2026-11-30: "Display the train model but as transparent and color less"; it was not drawn)
        if (hidden) { drawn.push({ ...x, ghost: true }); continue; }
        drawn.push(x);
        if (near(x.lon, x.lat)) features.push(point(x, pastProps(x)));
      }
      map.setTrains({ type: 'FeatureCollection', features });
      if (import.meta.env.DEV) window.__last3d = drawn;
      // Trails (Rewind only): every moving train in and near the view, but the picked one (its whole trip is drawn)
      if (view.trails) {
        const L = view.tailMs(), tails = [];
        const thinDeg = 0.5 * 360 / (512 * 2 ** map.zoom);   // (half a pixel: src/day-trains.js tailOf)
        for (const x of drawn) {
          if (x.id === view.picked || !near(x.lon, x.lat)) continue;
          const line = view.tailOf(x.id, L, thinDeg);
          if (line) tails.push({ type: 'Feature', properties: { late: lateClass(x.late) }, geometry: { type: 'LineString', coordinates: line } });
        }
        map.setTails({ type: 'FeatureCollection', features: tails });
        view.tailsDone();   // (the longest of them: where a pause's draw-back starts from)
        tailsShown = true;
      } else if (tailsShown) { tailsShown = false; map.setTails(null); }
    }
    // The picked train (src/day.js): its place in every frame, so the camera following it glides (as the open train live)
    const pk = view.picked, old = pk && dayById.get(pk), one = pk && view.placeOf(pk);
    if (one) {
      one.night = old?.night ?? 0;
      dayById.set(pk, one);
      const i = drawn.findIndex(d => d.id === pk);
      if (i >= 0) drawn[i] = drawn[i].ghost ? { ...one, ghost: true } : one;
    }
    map.tick(ts);
    map.setSelectedPlace(one || null, one ? pastProps(one) : null);
    if (one) map.drawIfMoved(one);
    view.placeBubble();
    // (its last piece up to the train every frame, joined to the rest as one line: no seam where they meet)
    // (sent only when the trip or the moment changed: its last piece is made anew each frame, and the whole trip went to
    // the map's worker in every frame, paused too; 2026-12-02)
    const trail = view.trail(), head = trail ? view.trailHead() : null;
    if (trail !== trailShown || (head ? view.moment !== headAt : headShown)) {
      trailShown = trail; headShown = Boolean(head); headAt = view.moment;
      let lines = trail;
      if (head) {
        const last = trail.at(-1)?.at(-1), joins = last && last[0] === head[0][0] && last[1] === head[0][1];
        lines = joins ? [...trail.slice(0, -1), trail.at(-1).concat(head.slice(1))] : [...trail, head];
      }
      map.setTrail(lines);
    }
    if (ts - sunDrawnAt > DAY_SUN_MS) { sunDrawnAt = ts; map.sunUpdate(); }   // (it draws itself again only a minute on)
    map.drawTrains();   // (the trains that moved, once, everything else of this frame in place)
  }

  // (Settings → At most 60 frames a second: the whole page's frames, the map's too, src/frame-cap.js)
  // A safety net (the review before version 1, 2026-12-04): one error in one frame ended the loop, every train standing
  // still until a reload. The next frame is asked for whatever happens; the error still goes to the page's error
  // catcher (index.html: the connection screen), the first and then one a minute or so, not 60 a second.
  let frameErrors = 0;
  function frame(ts) {
    try { frameWork(ts); } catch (e) {
      if (frameErrors++ % 3600 === 0) setTimeout(() => { throw e; });
    }
    requestAnimationFrame(frame);
  }
  function frameWork(ts) {
    if (lastFrameTs !== null) { const d = ts - lastFrameTs; if (d > 3 && d < 100) framePeriod += (d - framePeriod) * 0.1; }
    lastFrameTs = ts; frameNo++;
    const view = day();
    if (view?.past) { dayFrame(ts, view); return; }
    if (trailShown || headShown) { trailShown = null; headShown = false; map.setTrail(null); }   // (back to live: the Rewind train's line goes)
    if (tailsShown) { tailsShown = false; map.setTails(null); }   // (and the trails)
    const t = now() - drawDelay;
    // (Rewind open at live with a train picked, a phone: that train as the open one, placed every frame, its bubble by it;
    // src/day-view.js setMode)
    const pk = view?.isOpen && !panel.openId ? view.picked : null;
    const openId = panel.openId ?? pk;
    // (in whole frames, as Rewind's: by ms since the last draw, 33 ms came after two frames or three by chance at 60 Hz,
    // a train standing a frame now and then; found 2026-11-30 with Max's note of Rewind's jitter)
    // (a moving map at the still map's pace where the dots show, since 2026-12-01: map.trainsEvery's stillRule)
    const due = frameNo - liveFrame >= Math.max(1, Math.round(map.trainsEvery(Boolean(openId && map.following), true) / framePeriod));
    if (due || !all.length) {
      const sun = settings.dayNight ? sunFor(t) : null;
      all = places(t).map(x => ({ ...x, brand: lateness.brand(x.id), night: nightAt(x, sun) }));
      drawn = lightTest ? all.filter(x => x.id === openId || (lightTest(x) && filter.lateShows(legendKey(x))))
        : filter.active ? all.filter(x => x.id === openId || filter.shows(x.brand, legendKey(x))) : all;
      byId = new Map(all.map(x => [x.id, x]));
    } else if (openId && byId.has(openId)) {
      const x = trains.placedOne(openId, t);
      if (x) {
        const old = byId.get(openId), one = { ...x, brand: lateness.brand(x.id), night: old.night };
        byId.set(openId, one);
        for (const list of [all, drawn]) { const i = list.indexOf(old); if (i >= 0) list[i] = one; }
      }
    }
    if (import.meta.env.DEV) window.__last3d = drawn;   // what the 3D layer draws (tools/follow-check.mjs)
    if (due) {
      lastDraw = ts; liveFrame = nearFrame = frameNo;
      sendNear(map.nearView());
    } else if (map.moving && frameNo - nearFrame >= Math.max(1, Math.round(33 / framePeriod))) {
      // Between two refreshes, the map moving: a train the move brings into or near the view gets its dot at once (30
      // times a second it is looked for, as every dot was sent until 2026-12-01), from its place as last worked out.
      nearFrame = frameNo;
      const near = map.nearView();
      if (drawn.some(x => !sentIds.has(x.id) && near(x.lon, x.lat) && reportOf(x.id))) sendNear(near);
    }
    map.tick(ts);
    const sel = openId && byId.get(openId);
    const r = sel && reportOf(sel.id);
    map.setSelectedPlace(sel || null, r ? propsFor(r, sel) : null);
    route.tick(ts, pk ? null : sel);
    // (and a group's or a station's bubble with the bar open at live: by its trains as they move, not only as the camera
    // moves; found 2026-11-30 with Max's note of the group bubble)
    if (pk || (view?.isOpen && (view.bubbleShown || view.stationShown))) view.placeBubble();
    // (drawn in this frame only when the open train moved a tenth of a pixel or more)
    if (sel) map.drawIfMoved(sel);
    map.drawTrains();   // (the trains that moved, once, everything else of this frame in place)
  }

  if (import.meta.env.DEV) window.__drawn = () => ({ all: all.length, drawn: drawn.length });   // (tools/back-check.mjs)
  return {
    get all() { return all; },
    get drawn() { return drawn; },
    get byId() { return byId; },
    placeNow: id => (day()?.past ? day().placeOf(id) ?? dayById.get(id) ?? null : byId.get(id) ?? trains.placeOf(id, now() - drawDelay)),
    invalidate(fresh = false) { lastDraw = 0; liveFrame = -Infinity; if (fresh) { all = []; dayDrawn = null; } },
    light(fn) { lightTest = fn; lastDraw = 0; liveFrame = -Infinity; },
    start() { requestAnimationFrame(frame); },
  };
}
