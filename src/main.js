// Spårat's page: wires the parts together. Each feature lives in its own module with its own state; this file makes
// them in order and hands each what it needs.
// The stylesheet by part, in this order, first (so the look's variables are there before any part starts; the layers:
// src/css/tokens.css).
import './css/tokens.css';
import './css/base.css';
import './css/sheet.css';
import './css/page.css';
import './css/train-card.css';
import './css/board.css';
import './css/menu.css';
import './css/map.css';
import './css/settings-about.css';
import './css/my-trains.css';
import './css/disruptions.css';
import './css/shop.css';
import './css/stats.css';
import './css/scrollbar.css';
import './css/connection.css';
import './css/scale.css';
import './css/day.css';
import { createTrains, STAND_SPEED } from './trains.js';
import { createLateness, label } from './lateness.js';
import { createMap } from './map.js';
import { createPanel } from './panel.js';
import { createSpeedLog } from './speed-log.js';
import { stationsMatching } from './menu.js';
import { favourites } from './favourites.js';
import { settings, setSetting } from './settings.js';
import { capFrames } from './frame-cap.js';
capFrames(() => settings.cap60);   // (before the map: its frames too; src/frame-cap.js)
import { t, translatePage, lang } from './i18n.js';
import { appNotesState, msgIn, msgKey, unreachable } from './app-notes.js';
import { esc } from './html.js';
import { onTap, keepPressed } from './tap.js';
keepPressed();   // (a press stays with what the finger came down on, when that moved away under it: src/tap.js)
import { createStack } from './stack.js';
import { isWide, isNative } from './layout.js';
import { HISTORY_MS } from './live-file.js';
import { createLine } from './line.js';
import { createStart, groupPage } from './home.js';
import { createStartChips, START_KEYS } from './start-chips.js';
import { fetchBoard, fetchDisruptions, fetchDayArrivals, fetchRoute, hasKey } from './trafikverket.js';
import { createDisruptions, isWork } from './disruptions.js';
import { loadNet } from './rail-net.js';
import { createRoutes } from './routes.js';
import { now } from './clock.js';
import { createStats } from './stats.js';
import { createDayStats } from './day-stats.js';
import { createFilter } from './filter.js';
import { addScrollbar } from './scrollbar.js';
import { hashParams } from './address.js';
import { createStationList } from './station-list.js';
import { createRouteOverlay } from './route-overlay.js';
import { createFrame } from './frame.js';
import { createNavMenu } from './nav-menu.js';
import { createBack } from './back.js';
import { createDay } from './day.js';
import { createFeeds } from './live/feeds.js';
import { createStatus, noticeWords } from './live/status.js';
import { startNotice, noticeState } from './notice.js';
import { icon } from './icons.js';
import { createTrainPages } from './pages/train.js';
import { createStationPages } from './pages/station.js';
import { createPicker } from './pages/picker.js';
import { createDisruptionPages } from './pages/disruptions.js';
import { createHeldPages } from './pages/held.js';
import { createRouter } from './pages/router.js';
import { createAbout } from './about.js';
import { createSettingsPage } from './settings-page.js';
import { startChrome, buzz } from './chrome.js';
import { createFilterPills } from './filter-pills.js';
import { createSearch } from './search.js';
// The sheet's ideas: My trains and the change, "You seem to be on", Peek, the shop window, Share.
import { createMyTrains } from './my-trains.js';
import { createRide } from './ride.js';
import { createPeek } from './peek.js';
import { createShopWindow } from './shop-window.js';
import { sharedNumber, keepShared, dropShared } from './share.js';
import { startCount } from './count.js';

// ---- Where the data comes from: #replay=<name> plays a recording (data/positions-<name>.jsonl; the page's clock runs
// from its start); the public page reads the fetcher's files (VITE_DATA_URL; the dev page also #files=<address>, only
// there: a link can't point the public page elsewhere); else the key (the dev page, the Android dev app). ----
const hash = hashParams();
// (the public page, the site and the public app, ignores #replay: a link opened it dead, a map with no data that asked
// Trafikverket with no key; the review before version 1, 2026-12-04)
const PUBLIC = Boolean(import.meta.env.VITE_DATA_URL);
const replay = PUBLIC ? null : hash.get('replay');
const filesBase = replay ? null : (import.meta.env.DEV && hash.get('files')) || import.meta.env.VITE_DATA_URL || null;
const fromFiles = Boolean(filesBase);
// Planned maintenance (src/notice.js; Max, 2026-12-09): the site's notice.json, read by the pages that read the server's
// files (#notice=<address> on the dev page, for the tools); noticeSt: what it says now, worked out each second below.
const noticeUrl = fromFiles ? (import.meta.env.DEV && hash.get('notice')) || import.meta.env.VITE_NOTICE_URL || null : null;
const notice = startNotice(noticeUrl);
if (import.meta.env.DEV) window.__notice = notice;   // (the tools: set({ from, until, as }); tools/film.mjs)
let noticeSt = null;
const noticeWorking = () => noticeSt === 'down' || noticeSt === 'late';
const live = !replay && (hasKey || fromFiles);   // live data of some kind: stations, disruptions, stats, messages
const modeName = () => (replay ? `replay ${replay}` : fromFiles ? 'files' : 'live');
// A shared train (?train=531, older #train=531, src/share.js): opened once the trains are in (below); in the address as
// ?train= while its card is open, out once it is closed (the watch below).
const sharedAt = sharedNumber();
if (sharedAt) keepShared(sharedAt);
// The files come every 5 s, a few seconds after the reports: the map's moment 26 s behind instead of 21 (each train
// on its own elastic clock around it, src/trains.js; 30 s with one margin for all until 2026-12-08: 32 -> 25.7 s
// behind on average, the stops as many; tools/motion-check.mjs --files).
const FILES_DELAY_MS = 26 * 1000;

window.__started = true;
// How fast pages and the sheet go (Debug → Animation speed): src/css/tokens.css [data-mspeed].
const markMotion = () => { document.documentElement.dataset.mspeed = settings.motionSpeed; };
markMotion();   // (index.html reports it on screen if this line is never reached)
translatePage();

// ---- The data engines ----
// The rail network: the tracks the trains follow and the rail lines on the map; positions wait for it (failed: straight
// lines between reports).
// Asked until it arrives (the review before version 1, 2026-12-04: one failure left the whole visit without tracks,
// trains gliding straight): again after 5, 15 and 30 s, then every minute. netReady (what the positions wait for)
// settles at the first answer, or as nothing after 20 s (a slow line: the download goes on); netAny when it is in,
// however late: the trains, the routes, the rail lines and an open card's line take it then.
// The public page asks for it with ?v=<a short hash of the file> (tools/build-public.mjs: VITE_NET_V; 2026-12-05,
// v1 review r7-8): the web host lets a browser keep rail-net.json for an hour under its one name, so for an hour
// after a release a returning visitor ran the new page on the old tracks. With the hash a changed file has a new
// address. Without it (the developer's page, the app) the file is asked for as before.
const netV = import.meta.env.VITE_NET_V;
const netUrl = new URL(netV ? `rail-net.json?v=${netV}` : 'rail-net.json', location.href).href;
const NET_RETRY_MS = [5000, 15000, 30000], NET_RETRY_LAST_MS = 60000, NET_WAIT_MS = 20000;
let gotNet;
const netAny = new Promise((r) => { gotNet = r; });
function tryNet(tries = 0) {
  return loadNet(netUrl).then((n) => { gotNet(n); return n; }, (e) => {
    console.warn(`rail network: ${e.message} (run node tools/rail-net.mjs)`);
    setTimeout(() => tryNet(tries + 1), NET_RETRY_MS[tries] ?? NET_RETRY_LAST_MS);
    return null;
  });
}
const netReady = Promise.race([tryNet(), new Promise(r => setTimeout(() => r(null), NET_WAIT_MS))]);
let net = null;
netAny.then((n) => { net = n; });
const trains = createTrains(fromFiles ? { delayMs: FILES_DELAY_MS } : {});
const DRAW_DELAY_MS = trains.DELAY_MS;   // how far behind real time the map is drawn
if (import.meta.env.DEV) Object.assign(window, { __trains: trains, __now: now });   // (for tools/; not in a build)
// Each train's planned route: at junctions a coasting train takes the way to its next stop, and waits before it.
const routes = createRoutes();
trains.useRoutes(routes);
netAny.then((n) => { routes.setNet(n); trains.useNet(n); });
const lateness = createLateness();
if (import.meta.env.DEV) window.__lateness = lateness;   // (tools/ui-motion-check.mjs changes a train's minutes)
const stats = createStats({ keep: !replay });
const filter = createFilter();   // which trains the map shows (src/filter.js)
const speedLog = createSpeedLog();   // every train's speeds of the last 10 minutes (the card's own numbers)
// Today's arrivals for the stats: asked for only while shown (the key, or the fetcher's arrivals files).
const dayStats = live ? createDayStats({ now, loadArrivals: fromFiles ? (m, s) => feeds.arrivals(m, s) : fetchDayArrivals }) : null;
const minutesOf = id => lateness.get(id)?.minutes;
const lateOf = id => minutesOf(id) ?? null;
const labelFor = r => label(r.number, minutesOf(r.id));

// ---- The map, the card, the line on the map, the frame ----
let stack = null;   // the one sheet (src/stack.js): made last, once everything its pages use is there
let myTrains = null, ride = null, peek = null, shop = null;   // the sheet's ideas, made after the sheet
const holder = document.getElementById('page-holder');   // where the pages' parts wait while not shown
const mapEl = document.getElementById('map');
const panelEl = document.getElementById('panel');
const map = createMap('map', {
  // A plain tap on the map: ☰'s menu closes in the same tap, and the tap goes on to what is under it (src/stack.js R1, R2).
  onMapTap(e) {
    if (peek?.ate()) return true;   // (the finger lifted after a peek)
    if (day.tapBubble(e?.point)) return true;   // (Rewind's group bubble: its rows let the fingers through; src/day.js)
    nav.dismiss();
    return false;
  },
  railData: { trv: () => netAny.then(n => n.toGeoJSON()) },   // (late: drawn when it comes)
  // (the map's look file not in after 8 s: the start screen says so while it is asked again; src/map.js)
  onStyleWait() { const el = document.querySelector('#splash .splash-loading'); el.removeAttribute('data-t'); el.textContent = t('mapRetry'); },
  getTrains3d: () => frame.drawn,   // (drawn where this frame put them, the places the camera uses)
  // Each car of a model sits on the track (The day's trains are drawn straight: the live train's track is elsewhere).
  alongTrack: (id, d) => (day.past ? null : trains.along(id, d)),
  sunTime: () => (day.past ? day.view.moment : now() - DRAW_DELAY_MS),
  // A train opens its page and the camera follows it (R2); nothing: R1 (src/stack.js mapTap). At an earlier moment
  // (The day): the same, with a small bubble over the train instead of its page (src/day.js tap).
  // (a tap on empty map closes at once, no wait for a second tap: from 2026-11-30 it waited 320 ms, then 200, so a double
  // tap's zoom closed nothing, and the card closed 0.2-0.35 s late where the released v0.9.0 closed it in 30 ms; Max's
  // phone, 2026-12-01: "Dismissing a card now has a slight delay", "There IS a new problem with this, not something to
  // just accept", "Yes" to closing at once; a double tap's zoom closes the card, as in v0.9.0. A pinch still closes
  // nothing: src/stack.js mapTap. tap-check R1g: the card starts closing within 120 ms of a tap)
  onTrainTap(id, at) {
    if (day.tap(id, at)) return;
    if (trainPages.open(id, { fromMap: true })) return;
    stack.mapTap();
  },
  onStationTap(sig) { if (!day.station(sig)) stationPages.open(sig, { fromMap: true }); },   // (at an earlier moment: a bubble, src/day.js)
  onDisruptionTap(id) { disPages.open(id, { fromMap: true }); },
  onGroupTap(list) { if (day.taps) day.bubble(list); else picker.show(list, { fromMap: true }); },   // (Rewind's: src/day.js taps)
});
// #meter in the address: the frame meter (src/meter.js), loaded only then.
if (hash.has('meter')) import('./meter.js').then(m => m.startMeter(() => map.drawCounts()));
// The viewer count (Max, 2026-11-23; src/count.js): only builds made to count (VITE_COUNT_URL), app or site; Settings →
// Debug → "Don't count me" stops it here.
startCount({ url: import.meta.env.VITE_COUNT_URL, kind: isNative() ? 'a' : 's' });
const stations = createStationList({ routes, map });
const follow = id => map.follow(() => frame.placeNow(id), () => panel.setFollowing(false));   // (gone or dragged off: following stops)
const panel = createPanel(panelEl, {
  stationName: stations.name,
  // ("All stops" raises the sheet; "Fewer" lowers it in one glide: the page scrolls back to its top while the sheet goes
  // down (src/stack.js setIndex), the stops staying until the sheet's edge has covered them (src/pages/train.js level).
  // Until 2026-12-05 the page first scrolled to its top, then the list went in one frame, then the sheet slid: Max's
  // phone, "first closing the stops list, then sliding down the card. Should be one smooth motion".)
  onMore: full => stack.setLevel(full ? 2 : 1),
  settled: () => stack?.whenSettled() ?? Promise.resolve(),   // (the sheet has stopped gliding)
  onFold: (open, box) => (open ? stack.reveal(box) : stack.unreveal()),   // (its messages shown at once)
  onStop: sig => stationPages.open(sig),
  extra: id => trainPages.extras(id),
  onHead: () => stack?.refreshBar(),   // (its head line drawn again: share, star and Follow back in it)
  statusOf: id => status.lineOf(id),
  station: stations.get,
  lateOf: id => (trains.get(id) ? lateOf(id) : undefined),   // (null: on the map, its lateness not known yet)
  info: (box, c) => trainPages.info(box, c),
  places: (id, r, stops) => route.placesAhead(id, r, stops),
  wayOf: (id, r) => route.wayUnknown(id, r),   // (the way not known: the card's row and box)
  onSelect(id) {
    map.select(id);
    if (!id) map.unfollow();   // (the map stays exactly as it is)
    route.onSelect(id);
  },
  onRoute: (id, r) => route.onRoute(id, r),
  onTimes: (id, r) => route.onTimes(id, r),
  onFollow(id, on) {
    buzz();
    if (on) follow(id); else map.unfollow();
  },
});
const route = createRouteOverlay({ map, panel, trains, stations, net: () => net, netReady: netAny, netUrl,
  placeNow: id => frame.placeNow(id), drawnAt: id => frame.byId.get(id) });
netAny.then(() => setTimeout(() => panel.reroute()));   // (a card opened before the tracks came: its line along them)
startChrome({ map, mapEl });
for (const sel of ['#settings', '.help-body', '#conn-body']) addScrollbar(document.querySelector(sel));
const frame = createFrame({ trains, lateness, map, panel, filter, settings, route, places: at => (noticeWorking() ? [] : feeds.placed(at)), reportOf: id => feeds.reportOf(id),
  day: () => day.view, lateOf, drawDelay: DRAW_DELAY_MS, now });
frame.start();

// ---- Disruptions (live only): the data; their pages below ----
const disruptions = createDisruptions({ load: fromFiles ? () => feeds.fileOf('disruptions').then(f => f.disruptions) : fetchDisruptions, now, station: stations.get, net: () => net,
  onData({ geojson }) { map.setDisruptions(geojson); disPages.onData(); } });
if (live) Promise.all([netReady, stations.ready]).then(() => disruptions.start());
if (live) netAny.then(() => disruptions.redraw());   // (the tracks later than the disruptions: a slow line)

// ---- The pages a key names ----
// (each part gets the sheet as a getter: it is made last)
const trainPages = createTrainPages({ get stack() { return stack; }, trains, panel, panelEl, map, route, frame, speedLog, stations, disruptions, live, lateOf, minutesOf,
  labelFor, buzz, follow, holder, favourites, net: () => net, now, drawDelay: DRAW_DELAY_MS });
const stationPages = createStationPages({ get stack() { return stack; }, stations, map, route, favourites, holder, pickTrain: tr => trainPages.pick(tr), trains, live, settings, now });
const picker = createPicker({ get stack() { return stack; }, holder, openTrain: id => trainPages.open(id) });
const disPages = createDisruptionPages({ get stack() { return stack; }, disruptions, stationName: stations.name, map, now });
const about = createAbout({ map, panel, trains, lateness, mode: modeName, debugAsked: hash.get('debug'), keepAsked: !PUBLIC });

// ---- ☰'s menu, The day, the way back ----
// Rewind opened while the work goes on starts at the last moment with trains, not at the empty live end (Max,
// 2026-12-09): a minute before the slot the newest report is in began (a fetcher stopped mid-slot writes that slot only
// once it runs again, fetcher/history.mjs; the report's own time, so a page opened during the work finds it too).
const rewindFrom = () => {
  if (!noticeWorking()) return null;
  const newest = trains.reports().reduce((m, r) => Math.max(m, r?.time ?? 0), 0);
  return newest ? Math.floor(newest / HISTORY_MS) * HISTORY_MS - 60000 : null;
};
const day = createDay({ map, panel, panelEl, stack: () => stack, frame, feeds: () => feeds, net: () => net, fromFiles, now, drawDelay: DRAW_DELAY_MS, startAt: () => rewindFrom(),
  buzz, openTrain: id => trainPages.open(id), stationName: sig => stations.name(sig),
  openList: (list, pick) => picker.show(list, { fromMap: true, pick }),   // (Rewind's "+6": src/day.js tapBubble)
  stationAt: (sig) => { const st = stations.get(sig); return st ? stations.shownAt(st) : null; },
  // (a live train for Rewind's bubble at live: its number, company, lateness and where it is drawn; its trip's ends from its route)
  liveOf: (id) => { const r = trains.get(id), p = frame.placeNow(id); return r && p ? { id, number: r.number, brand: lateness.brand(id) ?? '', late: lateOf(id), lon: p.lon, lat: p.lat } : null; },
  routeOf: (id) => { const m = trainPages.trainInfo(id); return m ? fetchRoute(m.operational, m.date, m.number) : Promise.resolve(null); } });
const nav = createNavMenu({ stack: () => stack, mapEl, onDay: () => day.toggle(), onState: () => chips?.sync() });
const back = createBack({ nav, day, stack: () => stack });

// ---- The search; Home and the group pages ----
const search = createSearch({ get stack() { return stack; }, trains, lateness, lateOf, stations, frame, disruptions, trainPages, favourites });
const snapshot = (brand = null) => stats.snapshot({ count: trains.count, reports: trains.reports(), frame: frame.all, lateness, stations: stations.all,
  trainOf: id => trains.get(id), at: now(), replay: Boolean(replay), day: dayStats?.view(brand) ?? null, brand });
// (Statistik or a company's page: the stats' cancelled trains and today's arrivals are asked for)
const statsShown = () => { const top = stack?.top(); return top === 'stats' || Boolean(top?.startsWith('co:')); };
function wantStats() { if (live) stats.wantCancelled(feeds.askCancelled, now()); dayStats?.open(); }
const pageData = {
  frame: () => frame.all, lateOf, numberOf: id => trains.get(id)?.number ?? '?',
  favourites, stations: () => stations.all, location: () => map.location, stationName: stations.name,
  myTrains: () => myTrains?.mineHtml() ?? null,
  disruptions: () => (live && disruptions.loaded ? disruptions.list : null),
  snapshot, filter, still: STAND_SPEED,
  reveal: el => stack.reveal(el), unreveal: () => stack.unreveal(),
  // the lateness bar's colour: a filter with its pill, held on every page
  legend: { get: () => filter.lates, set: (k) => { filter.toggle('late', k); start.redraw(); } },
  statsActions: {
    openTrain: id => trainPages.open(id, { go: true }),
    openStation: sig => stationPages.open(sig, { go: true }),
    describe: (id) => { const r = trains.get(id); return r ? { number: r.number, brand: lateness.brand(id) ?? '', minutes: lateOf(id) } : null; },
  },
  onShow: wantStats,
  onLight: fn => frame.light(fn),
  fit(list) { if (list.length) map.fitPlaces(list); },   // (a group's trains, all of them in view)
};
// Home (the search bar alone) and its pages: Sparade, Statistik, Filter (src/home.js); the chips (made with the sheet)
const start = createStart(pageData);
let chips = null;
const line = createLine(document.getElementById('line'));
if (import.meta.env.DEV) window.__line = line;   // (for the tools: set(id, { html, onTap, onClose, priority }), clear(id); not in a build)
const pills = createFilterPills({ get stack() { return stack; }, filter, line, home: start, frame });
map.showRail('trv');

// ---- The live data and how it is doing ----
const feeds = createFeeds({ mode: { replay, fromFiles, filesBase }, trains, routes, lateness, stats, speedLog, stations, panel, netReady, now,
  onBatch: n => status.onBatch(n), wake: () => { stationPages.board.wake?.(); panel.wake?.(); } });
// What the site tells an installed app (src/app-notes.js; format-lock prep, 2026-12-16): "Update Spårat" when this
// version no longer works (a pill above the bar that stays; a tap opens the update), "A newer Spårat is available" and
// a short message from Max (closable, each once), and "Can't reach Spårat" after an hour of not reaching the site while
// online. Only in the app (the website is always the newest; window.__asApp on the dev page, for tools/film.mjs).
const APP_VERSION = typeof __VERSION__ === 'string' ? __VERSION__ : null;
const asApp = () => isNative() || (import.meta.env.DEV && window.__asApp === true);
const SITE_LINK = (() => { try { return noticeUrl ? new URL('/', noticeUrl).href : null; } catch { return null; } })();
const CLOSED_STORE = 'appNotesClosed', REACHED_STORE = 'reachedAt';
const stored = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback; } catch { return fallback; } };
const store = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* used now, not remembered */ } };
let appClosed = stored(CLOSED_STORE, {}), reachedAt = stored(REACHED_STORE, null), appNow = { mustUpdate: false, newer: null, msg: null, unreached: false };
const startedAt = Date.now();
const appLink = () => notice.app?.link ?? SITE_LINK;
const openAppLink = () => { const u = appLink(); if (u) window.open(u, '_blank', 'noopener'); };
function appTick() {
  const read = feeds.lastFileAt;
  if (read !== null && (!Number.isFinite(reachedAt) || read - reachedAt > 60e3)) { reachedAt = read; store(REACHED_STORE, reachedAt); }
  if (!asApp()) { appNow = { mustUpdate: false, newer: null, msg: null, unreached: false }; return; }
  const s = appNotesState(notice.app, APP_VERSION, appClosed);
  const unreached = (import.meta.env.DEV && window.__unreached === true) || fromFiles && unreachable({ online: navigator.onLine !== false,
    readSinceStart: read !== null, startedAt, reachedAt, t: Date.now() });
  appNow = { ...s, unreached: unreached && !s.mustUpdate };
  const mustUpdate = s.mustUpdate || feeds.state.positions === 'outdated';
  if (mustUpdate) line.set('app', { html: `${icon('warning', 16)}<span><b class="ln-notice">${esc(t('needsUpdate'))}</b></span>`, always: true, priority: 10, onTap: openAppLink });
  else if (appNow.unreached) line.set('app', { html: `${icon('warning', 16)}<span><b class="ln-notice">${esc(t('appUnreached'))}</b></span>`, always: true, priority: 10,
    onTap: () => { if (stack.top() !== 'page:conn') stack.open('page:conn'); } });
  else line.clear('app');
  if (s.newer && !mustUpdate) line.set('app-newer', { html: `${icon('info', 16)}<span>${esc(t('appNewer'))}</span>`, always: true, priority: 8, onTap: openAppLink, closeLabel: t('close'),
    onClose: () => { appClosed = { ...appClosed, newest: notice.app?.newest }; store(CLOSED_STORE, appClosed); line.clear('app-newer'); } });
  else line.clear('app-newer');
  const words = msgIn(s.msg, lang());
  if (words) line.set('app-msg', { html: `${icon('info', 16)}<span class="ln-wrap">${esc(words)}</span>`, always: true, priority: 7, closeLabel: t('close'),
    onClose: () => { appClosed = { ...appClosed, msg: msgKey(notice.app?.msg) }; store(CLOSED_STORE, appClosed); line.clear('app-msg'); } });
  else line.clear('app-msg');
}
const status = createStatus({ feeds, trains, stations, stats, panel, frame, mode: { replay, fromFiles }, drawDelay: DRAW_DELAY_MS, now,
  notice: () => ({ n: notice.current, st: noticeSt }), app: () => ({ ...appNow, inApp: asApp(), link: appLink() }) });
// The maintenance's pill above the bar (src/notice.js), its first word, "Maintenance", orange (Max, 2026-12-09): a tap opens Connection, which says the whole of it. While the work
// goes on, no live trains: the last ones are old data, not live (Max, 2026-12-09); they come back with the data.
function noticeTick(tNow) {
  const st = noticeState(notice.current, tNow, feeds.state.positions === 'paused');
  const was = noticeWorking();
  noticeSt = st;
  if (noticeWorking() !== was) frame.invalidate(true);
  const words = noticeWords(notice.current, st, tNow);
  if (!words) { line.clear('notice'); return; }
  // (the time left ticking in a span of its own, written in place: the pill drawn again each second would lose a tap,
  // src/line.js; Max, 2026-12-09 "a dynamic count down timer ticking down to online")
  line.set('notice', { html: `${icon('wrench', 16)}<span>${words.line.replace(/^(\S+)/, '<b class="ln-notice">$1</b>')}${words.left ? ' <span class="ln-count"></span>' : ''}</span>`, always: true, priority: 9,
    onTap: () => { if (stack.top() !== 'page:conn') stack.open('page:conn'); } });
  const left = document.querySelector('#line [data-ln="notice"] .ln-count');
  if (left && left.textContent !== words.left) left.textContent = words.left;
}
onTap(document.getElementById('status'), () => (stack.top() === 'page:conn' ? stack.back() : stack.open('page:conn')));
const settingsPage = createSettingsPage({ get stack() { return stack; }, map, day, search, panel, status, pills, home: start, board: stationPages.board, filter, frame, markMotion });
setInterval(() => {
  // (nothing while the app is hidden: its next second in view catches up; Max, 2026-12-02: "5" of the speed pass, so
  // Statistik's km driven no longer adds distance from speeds not updated meanwhile)
  if (document.hidden) return;
  const tNow = now();
  feeds.tick(tNow);
  noticeTick(tNow);
  appTick();
  trainPages.handover();
  if (!day.past) map.sunUpdate();   // (the sun's line moves on once a minute; The day's moment: its own frame)
  status.tick(tNow);
  chips?.draw();   // (their numbers)
  stats.tick(frame.all, tNow, id => trains.get(id));
  if (statsShown()) {   // (Home's and a company's page draw themselves: src/stack.js every)
    if (live) stats.wantCancelled(feeds.askCancelled, tNow);
    dayStats?.tick();
  }
}, 1000);

// ---- The one sheet ----
const held = createHeldPages({ holder, pages: {
  // (a computer: full, as tall as it is; Max, 2026-11-26: "Settings should start expanded on pc")
  settings: { el: settingsPage.el, name: () => t('settings'), kind: 'settings', onShow: settingsPage.onShow, startLevel: 2 },
  help: { el: about.el, name: () => t('aboutApp'), kind: 'help', startLevel: 2 },   // (opens full, as tall as it is)
  conn: { el: status.connPage, name: () => t('connTitle'), kind: 'conn', onShow: () => status.showConn(), half: () => status.conn.half() },
} });
const defineNow = createRouter({ home: start.home, own: key => start.define(key) ?? myTrains?.define(key) ?? ride?.define(key), train: id => trainPages.define(id),
  station: sig => stationPages.define(sig), picker: key => picker.define(key), dis: disPages, group: key => groupPage(key, pageData),
  held, live, day, stack: () => stack });
// The sheet's pages scroll themselves at full: with a mouse, our own thin bar for whichever is on top (src/scrollbar.js).
const pageBar = addScrollbar(null, { host: document.querySelector('#sheet .sh-pages') });
stack = createStack({
  sheet: document.getElementById('sheet'),
  define: defineNow,
  roots: START_KEYS,   // (the chips' cards)
  above: () => chips?.room() ?? 0,   // (the chips float on the sheet's edge at rest: the map's buttons above them)
  onPad: h => day.pad(h),
  onChange(pg) {
    nav.pageOnTop(pg.key);
    // (Home: the lateness bar's colour lit; a group's page and a trip light their own trains themselves)
    if (pg.key === 'home' || (pg.def.kind !== 'group' && pg.def.kind !== 'trip')) frame.light(null);
    route.pageOnTop(pg.def.kind);
    pageBar.follow(pg.el);
    chips?.sync();
    day?.sync();
  },
  onBack: () => back.step(),
  held: () => back.held(),
});
// A phone's train card goes to its smallest as a finger moves the map (a drag, a pinch, a turn; Max's phone, 2026-11-29:
// "When train card is open and you interact with the map (not dismissing the card) it should compact to its smallest");
// a tap still closes it (R1). Train cards only; a computer's card stays as it is.
map.onHandMove(() => {
  if (isWide() || day.past || stack.searching) return;
  if (stack.top()?.startsWith('train:') && stack.level > 0) stack.setLevel(0);
});
stack.onSearch((on) => {
  nav.close();
  document.documentElement.classList.toggle('searching', on);
  if (on) search.open();
  pageBar.follow(on ? document.getElementById('search-results') : stack.pageEl(stack.top()));
  chips.sync();
  day.sync();
});
chips = createStartChips({ stack: () => stack, held: () => nav.holding, has: key => key !== 'dislist' || live,
  counts: { dis: () => (live && disruptions.loaded ? start.disChip() : null), saved: () => start.savedCount() } });
chips.sync();
// Every row in the sheet is a door (data-go: the key it opens); a few do something else (data-act).
document.getElementById('sheet').addEventListener('click', (e) => {
  const b = e.target.closest('[data-go], [data-act], [data-legend], [data-filter], [data-cofilter], .dis-row[data-id]');
  if (!b) return;
  // (a company in Home's filter card: on or off right there, Home stays)
  if (b.dataset.cofilter !== undefined) { filter.toggle('brand', b.dataset.cofilter); return; }
  if (b.dataset.act === 'comore') { start.page('filter')?.toggleCo(); return; }
  // (any row opening a company's or a kind's page filters too, as Home's do: its pill stays after a map tap)
  const grp = /^(co|kind):(.*)$/.exec(b.dataset.go ?? '');
  if (grp) { const type = grp[1] === 'kind' ? 'kind' : 'brand'; if (!filter.has(type, grp[2])) filter.toggle(type, grp[2]); }
  // (a result of a typed search: kept for the empty search's "Recent"; the box still holds the text here, stack.open
  // empties it)
  const typed = b.dataset.go && b.closest('#search-results') && document.getElementById('search').value.trim();
  if (b.dataset.go) { if (stack.open(b.dataset.go, { go: true }) && typed) stack.remember(b.dataset.go); }
  else if (b.dataset.legend) pageData.legend.set(b.dataset.legend);
  else if (b.dataset.filter) {
    // (a company or kind picked on Home: a filter with its pill above the search bar, its × the only way out)
    const type = b.dataset.filter === 'kind' ? 'kind' : 'brand';
    if (!filter.has(type, b.dataset.v)) filter.toggle(type, b.dataset.v);
    stack.open(type === 'kind' ? `kind:${b.dataset.v}` : `co:${b.dataset.v}`);
  }
  else if (b.dataset.act === 'favtrain') trainPages.pickFavourite(b.dataset.n);
  else if (b.dataset.act === 'showonly') stack.pageDef(stack.top())?.toggleShowOnly?.();
  else if (b.dataset.act === 'allplaces') setSetting('allPlaces', !settings.allPlaces);
  else if (b.dataset.id && b.classList.contains('dis-row')) stack.open(`dis:${b.dataset.id}`);
});
// For the tools (tools/lib/screen.mjs): the stack's keys, its top, the sheet's height; opening and going back.
// Only on the developer's page, as the other tool hooks (v1 review r8-9: these two were set in every build).
if (import.meta.env.DEV) window.__stack = {
  keys: () => stack.keys(), top: () => stack.top(), names: () => stack.names(), get level() { return stack.level; },
  get heights() { return stack.heights; }, get searching() { return stack.searching; }, get target() { return stack.target; },
  whenSettled: () => stack.whenSettled(), onSettled: fn => stack.onSettled(fn),
  open: (key, opts) => stack.open(key, opts), back: () => stack.back(), home: level => stack.home(level), setLevel: i => stack.setLevel(i),
  recent: () => stack.recent(),
};

// ---- The sheet's ideas ----
const openTrainRow = r => trainPages.pick({ id: r.key, operational: r.operational, date: r.date, number: r.number, onMap: Boolean(trains.get(r.key)) });
const followOnly = id => map.follow(() => frame.placeNow(id), () => {});
// My trains: saved trips, pinned changes, the line above the bar (src/my-trains.js).
myTrains = createMyTrains({ stack, line, stationName: stations.name, findStations: text => stationsMatching(stations.all, text), openTrain: openTrainRow,
  trainInfo: id => trainPages.trainInfo(id),
  lateOf: key => (trains.get(key) ? lateOf(key) : null),   // (a change's first train with no expected time: its lateness on the map)
  showStation: (sig) => { const st = stations.get(sig); if (!st) return; map.unfollow(); map.goTo(stations.shownAt(st), Math.max(12, map.camera().z)); },
  redrawHome: () => { start.redraw(); chips.draw(); },
  // A saved trip on the map: all its stations in view with their names, only its next train(s) lit while on the map.
  showTrip({ sigs, trains: ids }) {
    const pts = sigs.map(s => stations.get(s)).filter(Boolean).map(stations.shownAt).filter(p => Number.isFinite(p.lon));
    if (pts.length > 1) { map.unfollow(); map.fitPlaces(pts); }
    map.setRouteStations(sigs);
    const on = new Set(ids.filter(id => frame.byId.has(id)));
    frame.light(on.size ? x => on.has(x.id) : null);
  } });
if (import.meta.env.DEV) {   // (tools/ideas-check.mjs)
  window.__routeSigs = () => map.routeStationsNow;
  window.__stationAt = (sig) => { const st = stations.get(sig); return st ? stations.shownAt(st) : null; };
}
// "You seem to be on 231" and the ride page (src/ride.js), only while My location is on.
ride = createRide({ map, stack, line, drawDelay: DRAW_DELAY_MS, frame: () => frame.all, info: id => trainPages.trainInfo(id), stationName: stations.name, lateOf,
  follow: followOnly, unfollow: () => map.unfollow() });
// Peek: hold a station on the map (src/peek.js).
peek = createPeek({ box: mapEl, stationAt: (x, y) => map.stationAt(x, y), load: sig => fetchBoard(sig, 'Avgang', now(), 3), stationName: stations.name,
  blocked: () => Boolean(shop?.running) });
// The shop window (src/shop-window.js; Settings → Shop window).
shop = createShopWindow({ map, enabled: () => settings.shopWindow,
  // (any page up counts, a train's card collapsed low too: it toured off and unfollowed a followed train; Max, 2026-11-28, "Fix all" on the code review's questions (TODO 78))
  busy: () => stack.level > 0 || stack.top() !== 'home' || stack.searching || nav.shown || day.busy,
  trains() {
    const said = new Map(speedLog.moving(now()));
    return frame.all.filter(x => !x.stale).map(x => ({ id: x.id, number: trains.get(x.id)?.number ?? '', brand: x.brand, lon: x.lon, lat: x.lat,
      // (a speed over 210 km/h is a glitch: the drawn speed then, else none)
      speed: [said.get(x.id), (x.v ?? 0) * 3.6].find(v => v !== undefined && v <= 210) ?? 0, bearing: x.bearing ?? 0, late: lateOf(x.id) }));
  },
  disruptions: () => (live && disruptions.loaded ? disruptions.list.filter(d => !isWork(d)).map(d => ({ id: d.id, header: d.header, place: disruptions.placeOf(d) })) : []),
  follow: followOnly, unfollow: () => map.unfollow() });
// A shared link: today's run of that number once the trains are in (on the map: there; otherwise as a starred train).
// (settle: the start's short wait after the first trains; a link in a page already running needs none)
async function openShared(number, settle) {
  await map.shown;
  const t0 = Date.now();
  if (!trains.count) settle = true;
  while (!trains.count && Date.now() - t0 < 15000) await new Promise(r => setTimeout(r, 300));
  if (settle) await new Promise(r => setTimeout(r, 1200));
  await trainPages.pickFavourite(number);
}
// The start's link stays in the address while a card of that number is in the sheet (another page on top of it too),
// and leaves it once none is: closed, or no run today (the search opened instead). Checked each second, also after
// the browser's back or Forward lands on an entry that still has it (the sheet's back guard copies the address).
let sharedPending = Boolean(sharedAt);
const cardOf = n => stack.keys().some(k => k.startsWith('train:') && trainPages.trainInfo(k.slice(6))?.number === n);
setInterval(() => { const n = !sharedPending && sharedNumber(location.hash, location.search); if (n && !cardOf(n)) dropShared(); }, 1000);
if (sharedAt) openShared(sharedAt, true).finally(() => { sharedPending = false; });
// A train link opened in a tab where the page is already open (pasted into the address, or followed there): only the
// address changed and nothing happened, the link was read once at the start (v1 review r5-6 B, 2026-12-05). The same
// as at the start: out of the address, the train opened (no run today: the search on its number). Only #train=<number>:
// the other keys (#view, #debug, #replay) are read at the start as before, a change of them does nothing.
// The link made a history entry of its own (the browser's, for the changed address): stepped back off it first, then the
// train opened. Opened on it, the sheet's back guard (src/stack.js) went on top of that entry: after the card and the
// pages under it were closed with the browser's back, two more presses did nothing before the page was left (one with
// nothing open before the link; the code review of 2026-12-05, seen in the test browser). Back on the entry from before
// the link the address is without #train= again. Should that step not come (nothing to step back to), as before: the
// link out of the address, the train opened where it is.
addEventListener('hashchange', () => {
  const number = sharedNumber(location.hash, '');   // (the #train= just pasted, not a ?train= kept from the start)
  if (!number) return;
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    removeEventListener('popstate', go);
    if (sharedNumber()) dropShared();
    openShared(number, false);
  };
  addEventListener('popstate', go);
  setTimeout(go, 700);
  // (the link's entry stays behind as a forward entry: cleaned of its #train and marked spent, so the browser's Forward
  // onto it is stepped straight back off by src/stack.js and closes nothing; until 2026-12-05 Forward was taken for a
  // back press, closed the card and the link opened it again: the night's second review, Max: "fix")
  dropShared();
  try { history.replaceState({ spent: 1 }, ''); } catch { /* (a sandboxed frame) */ }
  history.back();
});
if (import.meta.env.DEV) window.__ideas = { myTrains, ride, peek, shop, why: id => trainPages.why(id), stoodFor: id => trainPages.stoodFor(id), favourites };
