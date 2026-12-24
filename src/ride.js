// "You seem to be on 231" (Max's idea 7, build plan part 3) and the ride page.
// Only after a tap on My location (the map's button; the app never asks by itself): once it has given a fix, the phone's
// place is watched (watchPosition; the permission is already there) and fed to src/seem-on.js with the trains drawn
// near it, for GPS_KEEP_MS after the last tap (longer only while an offer shows or the ride page is open; the blue dot
// stays where it was last seen). The place is never stored or sent. The drawn trains run DRAW_DELAY behind real time, so each fix is
// compared with the trains at the fix's own moment: the fixes wait in a short list and the one at the drawn moment
// (between two fixes) is fed.
// When it offers a train: the line above the bar ('seemon', priority 30) "You seem to be on 231 → Malmö C · Ride
// along?"; × dismisses it, and that train is not offered again this session. A tap opens 'ride:<id>': next stop,
// minutes to it, lateness, track, the map following the train.
import { createSeemOn } from './seem-on.js';
import { fetchRoute } from './trafikverket.js';
import { now, hhmm } from './clock.js';
import { t } from './i18n.js';
import { esc } from './html.js';
import { icon } from './icons.js';
import { minutesText } from './tag.js';
import { lateClass } from './lateness.js';
import { stateHtml } from './state.js';
import { nextOf, momentOf, wholeCancelled } from './next-stop.js';
import { stopsOf, standing, whenAt, routeLate } from './panel.js';

const FEED_MS = 5000;           // a fix fed this often
const KEEP_MS = 3 * 60 * 1000;  // fixes kept this long
const LINE_KEEP_MS = 2 * 60 * 1000;   // the offer stays this long after the last fix that matched (a station with two trains)
const ROUTE_MS = 60 * 1000;
const RETRY_MS = 15 * 1000;     // after a failure, and never a second question while one is on its way
// The GPS watch stops this long after the last tap on My location, unless an offer is showing or the ride page is open
// (then it goes on while that lasts, and this long after); a new tap starts it again (Max, 2026-12-05; v1 review r5-5:
// one tap to see the nearest station kept the phone's GPS on, at high accuracy, for the rest of the visit: the button
// has no "off", so the map's location never went away).
const GPS_KEEP_MS = 5 * 60 * 1000;

// What the ride page says of a route now (late: the train's minutes late on the map, null: not known), by the card's
// own stops and rules (panel.js stopsOf, whenAt; next-stop.js), so the two pages cannot differ (v1 review r5-7,
// 2026-12-05): { state: 'cancelled' } (every stop cancelled: "Arrived" before), { state: 'arrived' }, or
// { state: 'next', station, at, guess, track }. Standing at a station (arrived, not left), the card names that station
// ("At Lund C"); here the next stop is the first one after it ("Next stop: Lund C" while standing at Lund C before).
// at: the card's whenAt; with no expected time on a late train the planned time plus the lateness, guess true, its
// "≈" ("0 min" at a time already past before, while the card said "≈ 12 min").
export function rideNext(route, late) {
  const stops = stopsOf(route);
  if (wholeCancelled(stops)) return { state: 'cancelled' };
  let i = nextOf(stops);
  if (i !== -1 && standing(stops[i])) i = stops.findIndex((s, j) => j > i && !momentOf(s).canceled);
  if (i === -1) return { state: 'arrived' };
  const s = stops[i], w = whenAt(s, late ?? routeLate(stops), false);
  return { state: 'next', station: s.station, at: w.at, guess: w.kind === 'guess', track: (s.arr ?? s.dep).track || s.dep?.track || '' };
}

// deps: { map, stack, line, drawDelay, frame() -> the drawn trains [{ id, lon, lat, bearing, v (m/s), stale }],
//   info(id) -> { number, operational, date } | null, stationName(sig), lateOf(id), follow(id), unfollow() }
export function createRide({ map, stack, line, drawDelay, frame, info, stationName, lateOf, follow, unfollow }) {
  const seem = createSeemOn();
  const fixes = [];
  const dismissed = new Set();
  let watch = null, offer = null, offerSeen = 0, lastFed = 0;
  let keepUntil = 0, lineUp = false, riding = null;   // watched until (Date.now()); the offer's line shows; the ride page shown (its train)
  const held = () => lineUp || riding !== null;
  const routes = new Map();   // id -> { at, route }
  const asking = new Map(), failedAt = new Map();   // id -> the question on its way; when the last one failed

  function add(fix) { fixes.push({ t: now(), lon: fix.lon, lat: fix.lat, accuracy: fix.accuracy ?? 0 }); while (fixes.length && fixes[0].t < now() - KEEP_MS) fixes.shift(); }
  // The place at moment T, between the fixes around it (null: none close enough).
  function placeAt(T) {
    let i = fixes.findIndex(f => f.t > T);
    if (i === 0) return null;
    if (i < 0) { const f = fixes.at(-1); return f && T - f.t < 15000 ? { ...f, t: T } : null; }
    const a = fixes[i - 1], b = fixes[i], k = (T - a.t) / ((b.t - a.t) || 1);
    return { t: T, lon: a.lon + (b.lon - a.lon) * k, lat: a.lat + (b.lat - a.lat) * k, accuracy: Math.max(a.accuracy, b.accuracy) };
  }
  async function start() {
    if (watch !== null || !navigator.geolocation) return;
    // never a question: only when the permission is already given (the button's own fix came)
    try { const p = await navigator.permissions?.query({ name: 'geolocation' }); if (p && p.state !== 'granted') return; } catch { /* not known: the button's fix says it is */ }
    if (watch !== null) return;
    watch = navigator.geolocation.watchPosition(p => add({ lon: p.coords.longitude, lat: p.coords.latitude, accuracy: p.coords.accuracy }),
      () => { /* a failed fix: the next one */ }, { enableHighAccuracy: true, maximumAge: 5000 });
  }
  function stop() {
    if (watch !== null) navigator.geolocation.clearWatch(watch);
    watch = null; fixes.length = 0; seem.clear();
    if (offer) { offer = null; line.clear('seemon'); }
    lineUp = false;
  }
  // (the button gives one fix a tap: each fix here is a tap on My location)
  map.onLocation((fix) => { keepUntil = Date.now() + GPS_KEEP_MS; add(fix); if (!document.hidden) start(); });
  // Not while the page is hidden (no GPS behind another app); back, again if My location is on and its time is not out.
  document.addEventListener('visibilitychange', () => { if (document.hidden) { if (watch !== null) { navigator.geolocation.clearWatch(watch); watch = null; } } else if (map.location && (held() || Date.now() < keepUntil)) start(); });

  async function routeOf(id) {
    const c = routes.get(id);
    if (c && Date.now() - c.at < ROUTE_MS) return c.route;
    if (asking.has(id)) return asking.get(id);
    const m = info(id);
    if (!m) return c?.route ?? null;
    const p = fetchRoute(m.operational, m.date, m.number).then((route) => { routes.set(id, { at: Date.now(), route }); failedAt.delete(id); return route; },
      () => { failedAt.set(id, Date.now()); return c?.route ?? null; }).finally(() => asking.delete(id));
    asking.set(id, p);
    return p;
  }
  // The page's own asking, once a second: when the route is old, not sooner than RETRY_MS after a failure (until
  // 2026-12-24 every second while it failed, on a train with poor coverage; the last code review, finding 10).
  const routeDue = (id) => { const c = routes.get(id); return (!c || Date.now() - c.at > ROUTE_MS) && Date.now() - (failedAt.get(id) ?? -Infinity) >= RETRY_MS; };
  const toOf = id => { const r = routes.get(id)?.route; return r?.to ? stationName(r.to) : null; };
  function showOffer() {
    if (!offer) { line.clear('seemon'); lineUp = false; return; }
    const to = toOf(offer.id);
    lineUp = true;
    line.set('seemon', { priority: 30, html: `<span class="ln-ic seem">${icon('train', 16)}</span><span>${esc(t('seemOn', offer.number, to))}</span>`,
      onTap: () => stack.open(`ride:${offer.id}`), onClose: () => { dismissed.add(offer.id); offer = null; seem.clear(); line.clear('seemon'); lineUp = false; }, closeLabel: t('seemOnNo') });
  }
  function tick() {
    if (!map.location) { if (watch !== null || fixes.length) stop(); return; }
    // GPS_KEEP_MS after the last tap, an offer's line or the ride page: the watch off (the map keeps its blue dot)
    if (held()) keepUntil = Date.now() + GPS_KEEP_MS;
    else if (Date.now() >= keepUntil && (watch !== null || fixes.length)) { stop(); return; }
    // An offer ends LINE_KEEP_MS after the last fix that matched, also when no fix comes any more (a tunnel, indoors;
    // the code review of 2026-12-05): it was ended only further down, where a fix had been fed, so with the fixes gone
    // its line stayed, held() stayed true and the watch above never stopped: the battery case GPS_KEEP_MS is for.
    // Not while the ride page is open (riding; the night's second review, 2026-12-05): the page holds the watch by
    // itself and the offer has no line then. Ended there too, after a tunnel longer than LINE_KEEP_MS the first fix
    // that matched found no offer and put "You seem to be on …" up again, over the ride page. Once the page is closed
    // the offer ends by its time as above.
    const T = now() - drawDelay;
    const endOffer = () => { if (riding === null && offer && T - offerSeen > LINE_KEEP_MS) { offer = null; showOffer(); } };
    if (!fixes.length) { endOffer(); return; }
    if (T - lastFed < FEED_MS - 50) return;
    const p = placeAt(T);
    if (!p) { endOffer(); return; }
    lastFed = T;
    const k = Math.cos(p.lat * Math.PI / 180);
    const near = frame().filter(x => !x.stale && Math.abs(x.lat - p.lat) < 0.03 && Math.abs(x.lon - p.lon) * k < 0.03)
      .map(x => ({ id: x.id, number: info(x.id)?.number ?? '', lon: x.lon, lat: x.lat, bearing: x.bearing ?? 0, speed: (x.v ?? 0) * 3.6 }));
    const got = seem.feed(p, near);
    if (got && !dismissed.has(got.id)) {
      offerSeen = T;
      if (offer?.id !== got.id) { offer = got; showOffer(); routeOf(got.id).then(() => { if (offer?.id === got.id) showOffer(); }); }
    } else endOffer();
  }
  setInterval(() => { if (!document.hidden) tick(); }, 1000);   // (hidden: nothing; Max, 2026-12-02)

  // ---------- the ride page ----------
  function ridePage(id) {
    const m0 = info(id);
    if (!m0) return null;
    let el = null, route = null;
    function draw() {
      if (!el) return;
      const late = lateOf(id), to = route?.to ? stationName(route.to) : null;
      const next = route ? rideNext(route, late) : null;   // (the card's stops and rules: rideNext, above)
      let body;
      if (!route) body = stateHtml('loading', t('loadingRoute'));
      else if (next.state === 'cancelled') body = stateHtml('error', t('cancelled'));   // (as the card: never "Arrived")
      else if (next.state === 'arrived') body = stateHtml('empty', t('rideArrived'));
      else {
        const { at, track } = next, min = Math.max(0, Math.round((at - now()) / 60000));
        body = `<div class="ride-next" data-sig="${esc(next.station)}"><small>${esc(t('rideNextStop'))}</small><b>${esc(stationName(next.station))}</b>` +
          `<span class="ride-min"><b>${next.guess ? '≈ ' : ''}${min}</b> min</span><small>${esc(t('rideAt', hhmm(at)))}</small></div>` +
          `<div class="tiles"><div class="tile t-${late === null || late === undefined ? 'unknown' : lateClass(late)}"><b>${late === null || late === undefined ? '–' : esc(minutesText(late))}</b><small>${esc(t('lateness'))}</small></div>` +
          `<div class="tile"><b>${esc(track || '–')}</b><small>${esc(t('track'))}</small></div></div>`;
      }
      const html = `<div class="ride"><small class="ride-lab">${icon('train', 15)} ${esc(t('riding'))}</small><b class="ttl">${esc(`${m0.number}${to ? ` → ${to}` : ''}`)}</b>${body}` +
        `<button type="button" class="show-only" data-go="train:${esc(id)}">${icon('chevron', 18)}<span>${esc(t('rideCard'))}</span></button></div>`;
      if (el._h !== html) { el.innerHTML = html; el._h = html; }
    }
    const load = () => routeOf(id).then((r) => { route = r; draw(); });
    return {
      name: () => t('rideName', m0.number), kind: 'ride',
      mount(page) { el = page; },
      show() { line.clear('seemon'); lineUp = false; riding = id; draw(); load(); follow(id); },
      hide() { if (riding === id) riding = null; unfollow(); },
      unmount() { if (riding === id) riding = null; unfollow(); },
      every() { draw(); if (routeDue(id)) load(); },
      redraw: () => { if (el) el._h = ''; draw(); },
    };
  }
  return { define: key => (key.startsWith('ride:') ? ridePage(key.slice(5)) : undefined), get offer() { return offer; }, get watching() { return watch !== null; },
    pretendLastTap(agoMs) { keepUntil = Date.now() - agoMs + GPS_KEEP_MS; },   // (tools: no 5-minute wait)
    // (tools: an offer up without a ride; and its last matching fix that long ago, no 2-minute wait)
    pretendOffer(id, number) { offer = { id, number }; offerSeen = now() - drawDelay; showOffer(); },
    pretendOfferSeen(agoMs) { offerSeen -= agoMs; } };
}
