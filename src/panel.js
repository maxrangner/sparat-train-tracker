// The panel that opens when a train is tapped: where it runs and every stop, planned and actual.
// Compact (Max, 2026-11-15, sketch C): the number, two tiles (the lateness now; the minutes to a stop, the end station
// unless another is picked from the stops ahead) and the trip as one line. "All stops", or a drag up on a phone, opens
// it full (class "full", src/stack.js): the star, Läget (warnings, the train's state, Trafikverket's notes) and the
// timeline of every stop. On the full card "i" next to the star (class "info"; Max, 2026-11-20) swaps the notes and
// the stops for the train's own numbers
// (src/train-info.js, drawn by options.info each second while shown); "i" again brings the stops back.
// "All places" above the stops on the full card (Max, 2026-11-21, sketch C) puts every place the train passes without
// stopping between them (options.places, src/places-ahead.js): passed with Trafikverket's times, ahead names only.
import { fetchRoute } from './trafikverket.js';
import { lateClass } from './lateness.js';
import { minutesText } from './tag.js';
import { roll, flash, reduceMotion, glideHeight, ms, easing } from './motion.js';
import { stateHtml } from './state.js';
import { icon } from './icons.js';
import { t, failText } from './i18n.js';
import { hhmm, now } from './clock.js';
import { settings } from './settings.js';
import { abroadEnds, flagSvg } from './abroad.js';
import { momentOf, nextOf, wholeCancelled } from './next-stop.js';

import { esc } from './html.js';
import { isWide } from './layout.js';
import { ownList } from './own-list.js';

const time = t => (t ? hhmm(t) : '');

// Trafikverket's notes on the full card fold under one line (Max, 2026-11-16: they "sometimes take a lot of space";
// folded by default (Max, 2026-11-16: "change default to collapsed"), problems fold too, with a red ⚠ and their count on the
// line). Every card opens with them folded, an opened fold not remembered (Max, 2026-11-23: "'Meddelanden' should be
// compacted by default"; it was remembered on this device until then).
let notesOpen = false;
// "All places": Settings → All places since 2026-11-22 (settings.allPlaces; a switch on the card until then).
// Open: the notes, with only a small ⌃ at the top right to fold them (Max, 2026-11-16: no ⚠ or "Notes (3)" then).
// Since 2026-11-24 the station's look (src/board.js msgsHtml; Max: "Messages in station card looks like this, with yellow
// background. Shouldn't train cards be like this as well?"): a yellow line with ⚠, "3 messages about the train" and ⌄,
// opened the same line with ⌃ and the messages under it, each a yellow tile (problems in red).
// Since 2026-11-25 (Max, from his phone, 8148): one section "Läget" / "Status" holds, in this order, (a) the warnings in
// red with a red ⚠ (Trafikverket's problems, cancelled stops), (b) the train's state in grey (src/live/status.js
// statusLine, the old-data note: .tv-state, put again each second by setStatus), (c) Trafikverket's other notes. Its
// line has the count, red (⚠ and count) when (a) has anything. The compact card shows none of it: a sign beside "More".
const notesBox = ({ warn, state, notes }) => {
  const n = warn.length + state.length + notes.length;
  return `<div class="tv-box board-msgs${notesOpen ? ' open' : ''}${warn.length ? ' warn' : ''}">` +
    `<button type="button" class="tv-toggle board-msgs-toggle${notesOpen ? ' tv-fold' : ''}" aria-expanded="${notesOpen}" aria-label="${esc(notesOpen ? t('foldNotes') : t('trainStatusCount', n))}">` +
    `${icon('warning', 17)}<span>${t('trainStatus')}</span><b class="tv-n">${n}</b>` +
    `${icon(notesOpen ? 'chevronUp' : 'chevronDown', 16)}</button>` +
    (notesOpen ? `<div class="panel-tvnotes board-msg-list">${warn.join('')}<div class="tv-state">${state.join('')}</div>${notes.join('')}</div>` : '') + '</div>';
};
const stateLine = text => `<p class="panel-tvnote board-msg tv-st">${esc(text)}</p>`;
// The way not known (TODO 77; Max, 2026-11-28: "I want reality to be clear to the user"; his picks: a box of its own
// above Läget, and the same on the compact card). w: src/route-overlay.js wayUnknown ({ legs, gone, retimed }), name: a
// station's name. What we know, not a guess at the cause (the UX review): a leg not known names its two stops (also
// before the train gets there; Codex), the stops Trafikverket took out, and that the dashed line is ours while stops
// and times are Trafikverket's. With no leg left: another way today, or only a stop not called at.
const dash = '<svg class="way-dash" width="22" height="8" viewBox="0 0 22 8" aria-hidden="true"><line x1="1" y1="4" x2="21" y2="4" stroke="currentColor" stroke-width="3" stroke-dasharray="4 3"/></svg>';
function wayText(w, name) {
  if (!w || (!w.legs.length && !w.gone.length)) return null;
  const gone = w.gone.map(name);
  if (w.legs.length) {
    const l = w.legs[0];
    return { title: t('wayTitle', name(l.from), name(w.legs.at(-1).to)), short: t('wayTitle', name(l.from), name(w.legs.at(-1).to)),
      lines: [...(gone.length ? [t('wayGone', gone)] : []), ...(w.legs.some(x => x.left) ? [t('wayLeft')] : []), t('wayLine')], legs: true };
  }
  return w.retimed ? { title: t('wayOther'), short: `${t('wayOther')} · ${t('wayNoStop', gone)}`, lines: [t('wayGone', gone)], legs: false }
    : { title: t('wayNoStop', gone), short: t('wayNoStop', gone), lines: [], legs: false };
}
const wayBox = x => `<div class="way-box"><p class="way-title">${dash}<span>${esc(x.title)}</span></p>` +
  x.lines.map(s => `<p class="way-why">${esc(s)}</p>`).join('') + '</div>';
const wayRow = x => `<button type="button" class="way-row">${dash}<span>${esc(x.short)}</span>${icon('chevronUp', 16)}</button>`;
// The compact card's sign beside "More": a red "!" for a warning, the dashed line for a way not known, a grey "i" for a
// state note or old data.
const signHtml = k => (k === 'warn' ? icon('info', 16) : k === 'way' ? dash : k === 'note' ? icon('about', 16) : '');

// "12 min", "1 h 5 min" (both languages: "tim" made the tile overflow, Max 2026-11-15); 0 or less: "Now".
const inText = ms => {
  const m = Math.round(ms / 60000);
  if (m <= 0) return t('cdNow');
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

// The stops a passenger sees, one per station: arrival and departure at the same station merged (they can come in
// either order when both have the same planned minute).
export function stopsOf(route) {
  const stops = [];
  for (const s of route.stops.filter(x => x.advertised)) {
    const slot = s.activity === 'Avgang' ? 'dep' : 'arr';
    const last = stops.at(-1);
    if (last && last.station === s.station && !last[slot]) { last[slot] = s; continue; }
    stops.push({ station: s.station, [slot]: s });
  }
  return stops;
}
// The next stop and a stop's moment: src/next-stop.js (one rule for the card, its "i" page and the ride page).
// Standing at stop s: arrived there, not left.
export const standing = s => Boolean(s?.arr?.actual && s.dep && !s.dep.actual);
// When the train is (expected) at stop s, counting down to it: { at, kind } with kind 'actual', 'est'
// (Trafikverket's expected time), 'guess' (planned plus the lateness now: Max, 2026-11-15, 1B) or 'planned'
// (Debug → "With no expected time: Planned"). here: it stands there now, so: when it leaves.
// (Also the ride page's rule, src/ride.js, with stopsOf and standing: the two pages cannot differ; v1 review r5-7.)
export function whenAt(s, late, here) {
  const x = here ? s.dep ?? s.arr : s.arr ?? s.dep;
  if (x.actual) return { at: x.actual, kind: 'actual' };
  if (x.estimated) return { at: x.estimated, kind: 'est' };
  if (late > 0) return { at: x.planned + late * 60000, kind: 'guess' };
  return { at: x.planned, kind: 'planned' };
}
// The lateness the route tells (a train not on the map): the last actual time against its plan.
export function routeLate(stops) {
  for (let i = stops.length - 1; i >= 0; i--) {
    for (const x of [stops[i].dep, stops[i].arr]) {
      if (x?.actual && x.planned) return Math.round((x.actual - x.planned) / 60000);
    }
  }
  return null;
}

// onSelect(id or null): a train was opened, or the panel closed. onFollow(id, on): Follow was pressed (the sheet's
// Follow, src/stack.js, through toggleFollow). onRoute(id, route): the open train's route has loaded (fetchRoute), e.g.
// to draw its path.
// lateOf(id): the train's minutes late now, as on the map (undefined: not on the map; null: not known).
// station(sig): the station ({ name, lon, lat, country }), for a trip's end abroad (src/abroad.js).
// What the map draws of a trip (src/main.js onRoute: the line, its stop names, the leg abroad), without the times:
// two routes with the same shape draw the same.
const tripShape = route => JSON.stringify([route?.from, route?.to, route?.pieces,
  (route?.stops ?? []).map(s => `${s.station}|${s.activity}|${s.advertised ? 1 : 0}|${s.canceled ? 1 : 0}`)]);

// places(id, route, stops): the places passed without stopping between the card's stops (src/places-ahead.js tripPlaces).
// In the one sheet (2026-11-22, src/stack.js; its ‹, star and Follow are the sheet's): onMore(full) is what "All
// stops" / "Fewer" ask for (the sheet to full or half; the page then sets .full); onStop(sig): a stop in the timeline
// tapped (its station's page); onFold(open, box): its messages opened or shut (box: their part).
export function createPanel(el, { stationName, station = () => undefined, onSelect, onFollow, onRoute, onTimes = null, lateOf, info, places, statusOf, onMore, onStop, onFold, extra = null, onHead, wayOf = null, settled = () => Promise.resolve() }) {
  let openId = null;
  let following = false;
  let canFollow = true;   // false for a train that isn't on the map
  let number = null;      // the open train's public number (the sheet's star, src/main.js)
  let shown = null;       // { train, route, stops }: what the panel shows, to redraw it in another language
  let target = null;      // the station counted down to (null: the end station); kept while the card is open
  let picking = false;    // the list of stops to count down to is open
  let opening = false, closing = false;   // it slides open (only when it opens, not at each redraw) and closed
  let infoOn = false;     // the train's own numbers instead of its stops ("i")
  let statusText = '';    // the train's state in words (src/live/status.js statusLine), each second; '' for nothing
  let laget = null;       // what the last draw found: { warn, notes } (Läget's lines), asOf (the route's file time)
  // The notes' fold answers a press and lift on it, not only a click (Max's PC, 2026-11-24: "Sometimes I have to click
  // several times for it to expand"): a click needs the press and the lift on the same element, so one that moved or
  // was drawn again in between (the card gliding after "More") got nothing. The click a lift may still bring is let go.
  let foldPress = null, foldLetGo = 0, foldNow = null;
  el.addEventListener('pointerdown', (e) => { foldPress = e.button === 0 && e.target.closest('.tv-toggle') ? { x: e.clientX, y: e.clientY, t: performance.now() } : null; });
  el.addEventListener('pointerup', (e) => {
    const p = foldPress;
    foldPress = null;
    if (!p || !foldNow || !e.target.closest('.tv-box') || Math.hypot(e.clientX - p.x, e.clientY - p.y) > 12 || performance.now() - p.t > 900) return;
    foldLetGo = performance.now() + 600;
    foldNow();
  });

  // The top line: the train's number and company, then "i" (shown only when full); the sheet puts its ‹, share, star
  // and Follow in it (src/stack.js syncBar, the train page's barIn).
  const head = (train, company) =>
    // (the company on a line of its own under the number, with the destination when collapsed: Max, 2026-11-24, "yes, on
    // pc and phone"; beside the number it was cut short once ‹ came on the line)
    `<div class="panel-head pg-head"><span class="panel-title"><strong>${esc(train.number ?? train.label)}</strong><span class="panel-sub">` +
    (company ? `<span class="panel-co">${esc(company)}</span>` : '') + `</span></span><span class="panel-buttons">` +
    (info ? `<button class="panel-info" type="button" aria-pressed="${infoOn}" aria-label="${t('tiButton')}">${icon('about')}</button>` : '') +
    `</span></div>`;
  function wireHead() {
    const i = el.querySelector('.panel-info');
    if (i) i.onclick = () => setInfo(!infoOn);
    onHead?.(el.querySelector('.panel-head'));   // (a new head line: the sheet puts the page's buttons in it again)
  }
  function setInfo(on) {
    infoOn = on;
    el.classList.toggle('info', on);
    el.querySelector('.panel-info')?.setAttribute('aria-pressed', String(on));
    if (on) { const box = el.querySelector('.panel-info-box'); if (box) box.scrollTop = 0; drawInfo(); }
    else requestAnimationFrame(toNext);
  }
  const drawInfo = () => {
    if (!infoOn || !shown?.route || !el.classList.contains('full')) return;
    info?.(el.querySelector('.panel-info-box'), { id: openId, number, stops: shown.stops ?? [], route: shown.route });
  };
  // (the sheet's Follow shows it: src/stack.js syncBar reads `following`)
  function setFollowing(on) { following = on; }

  // While a card is open its times are asked for again every minute (Max, 2026-11-14: they came only once, when
  // it opened, so new actual times never showed). The table keeps where it was scrolled to.
  // Not while the page is hidden (Codex's beta review point 6); wake() asks at once when it is back in front.
  // The map's line, its stop names and the leg abroad (onRoute) are drawn again when the trip itself changed: its
  // stops in order, which are stops, which are cancelled, its ends (point 12: they were drawn once, so a diversion
  // showed on the map only after reopening the card). Times alone don't redraw it (a new path search costs ~45 ms).
  const REFRESH_MS = 60000;
  let refreshTimer = null;
  function refreshLater(train, ms = REFRESH_MS) {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(async () => {
      if (openId !== train.id) return;
      if (document.hidden) { refreshLater(train); return; }
      try {
        const route = await fetchRoute(train.operational, train.date, train.number);
        if (openId !== train.id) return;
        const first = !shown?.route;
        const changed = first || tripShape(shown.route) !== tripShape(route);
        shown = { train, route };
        if (changed) onRoute?.(train.id, route);
        else onTimes?.(train.id, route);   // (passed stops and Trafikverket's changes: the way not known again, TODO 77)
        draw(train, route, { keepScroll: !first });
      } catch (e) {
        console.warn('route refresh:', e.message);
      }
      refreshLater(train);
    }, ms);
  }
  const wake = () => { if (openId && shown?.train?.id === openId) refreshLater(shown.train, 0); };
  // The open train's route given to onRoute again (src/main.js gotStations: the stations came after the card opened).
  const reroute = () => { if (openId && shown?.route && shown.train?.id === openId) onRoute?.(openId, shown.route); };

  function close() {
    clearTimeout(refreshTimer);
    openId = null;
    picking = false; el.classList.remove('picking');   // (the chooser goes with the card: the map kept waiting for it)
    el.hidden = true;
    el.innerHTML = '';
    onSelect?.(null);
  }

  // follow: false for a train that isn't on the map (picked from the timetable search).
  async function open(train, { follow = true } = {}) {
    // Card to card (Max's pick 5, 2026-11-20: "Make that numbers roll like the others"): another train picked while a
    // card shows one keeps the card; the number rolls at once, the rest (dimmed) stays until the new timetable is in,
    // then the lateness and the time to the stop roll to the new train's, changed words fade over, the trip bar glides.
    const swap = !el.hidden && openId !== null && openId !== train.id && !el.classList.contains('full') && el.querySelector('.cd .cd-late')
      && !reduceMotion() ? cardNumbers() : null;
    openId = train.id;
    lateSeen = null;   // (a card opening shows its lateness at once)
    number = train.number ?? null;
    following = follow;   // opening a train on the map starts following it (main.js)
    canFollow = follow;
    target = null;
    notesOpen = false;
    picking = false;
    onSelect?.(train.id);
    el.hidden = false;
    el.classList.remove('full');   // always opens compact (the Train card setting went, Max 2026-11-20)
    infoOn = false; el.classList.remove('info');
    shown = { train, route: null };
    laget = null;
    if (swap) {
      const old = el.querySelector('.panel-head');
      old.outerHTML = head(train);
      const strong = el.querySelector('.panel-title strong'), to = Number(strong.textContent);
      if (Number.isInteger(swap.number) && Number.isInteger(to) && swap.number !== to) { strong._v = swap.number; roll(strong, to, 0, '', String); swap.rolling = strong; }
      if (el.querySelector('.panel-co')?.textContent !== swap.company) flash(el.querySelector('.panel-co'), 'fresh');
      for (const c of el.children) if (!c.classList.contains('panel-head')) c.classList.add('busy');
    } else el.innerHTML = head(train) + stateHtml('loading', t('loadingRoute'));
    wireHead();
    // The train's state at once (Läget and the sign by "More" have it when the timetable is in).
    statusText = statusOf?.(train.id) ?? '';

    let route;
    try {
      route = await fetchRoute(train.operational, train.date, train.number);
    } catch (e) {
      if (openId === train.id) {
        // (one plain sentence, the raw text to the console: i18n.js failText; asked again by refreshLater)
        const why = failText('routeFailed', e);
        if (swap) { el.innerHTML = head(train) + stateHtml('error', why); wireHead(); }
        else el.querySelector('.state').outerHTML = stateHtml('error', why);
        refreshLater(train);
      }
      return;
    }
    if (openId !== train.id) return;   // another train was tapped meanwhile
    onRoute?.(train.id, route);
    shown = { train, route };
    draw(train, route);
    if (swap) rollIn(swap);
    refreshLater(train);
  }
  // What the card shows now, as numbers (for the swap above): the train number, the minutes late, the minutes to the
  // stop, the trip bar's place, the words under the tiles and the stations.
  function cardNumbers() {
    const q = s => el.querySelector(s);
    const lateText = q('.cd-late b')?.textContent.trim() ?? '', stopText = q('.cd-stop b')?.textContent.trim() ?? '';
    const late = lateText === minutesText(0) ? 0 : (/^([+−-])(\d+) min$/.exec(lateText) ?? []);
    const stop = /^(?:(\d+) h )?(\d+) min$/.exec(stopText);
    return {
      number: Number(q('.panel-title strong')?.textContent), company: q('.panel-co')?.textContent ?? '',
      late: late === 0 ? 0 : late[2] ? (late[1] === '+' ? 1 : -1) * Number(late[2]) : null,
      stop: stop ? Number(stop[1] ?? 0) * 60 + Number(stop[2]) : null,
      done: q('.cd-done')?.style.width, at: q('.cd-train')?.style.left, next: q('.cd-next')?.style.left,
      words: [...el.querySelectorAll('.cd small, .cd-names > *')].map(x => x.textContent),
    };
  }
  // The new train's card just drawn: its numbers roll from the old train's, its bar glides from where the old one was.
  // (The tiles are not drawn again meanwhile: holdGlance.)
  function rollIn(old) {
    holdGlance = performance.now() + 750;
    // the head was drawn again with the timetable: the number still rolling stays
    const head = el.querySelector('.panel-title strong');
    if (old.rolling && head && head.textContent === String(old.rolling._v)) head.replaceWith(old.rolling);
    const late = el.querySelector('.cd-late b'), stop = el.querySelector('.cd-stop b');
    const now = cardNumbers();
    if (late && old.late !== null && now.late !== null) {
      const end = late.textContent;
      late._v = old.late;
      roll(late, now.late, 0, '', (n, last) => (last ? end : n === 0 ? '0 min' : minutesText(n)));
    }
    if (stop && old.stop !== null && now.stop !== null) {
      const end = stop.textContent;
      stop._v = old.stop;
      roll(stop, now.stop, 0, '', (n, last) => (last ? end : n < 60 ? `${n} min` : `${Math.floor(n / 60)} h ${n % 60} min`));
    }
    const done = el.querySelector('.cd-done'), train = el.querySelector('.cd-train'), nx = el.querySelector('.cd-next');
    if (done && train && old.done && old.at) {
      const to = [done.style.width, train.style.left, nx?.style.left];
      done.style.width = old.done; train.style.left = old.at;
      if (nx && old.next) nx.style.left = old.next;
      void done.offsetWidth;
      done.classList.add('moving'); train.classList.add('moving'); nx?.classList.add('moving');
      done.style.width = to[0]; train.style.left = to[1];
      if (nx) nx.style.left = to[2];
    }
    [...el.querySelectorAll('.cd small, .cd-names > *')].forEach((x, i) => { if (x.textContent !== old.words[i]) flash(x, 'fresh'); });
  }

  // The minutes late now: as on the map while the train is on it, else from its route.
  // (on the map with no passing reported yet: from its route too)
  const lateNow = stops => lateOf?.(openId) ?? routeLate(stops);

  // A train that isn't on the map (a shared or starred link, a search pick): one line over the tiles that says so and why
  // (Max, 2026-12-05: a shared train not on the map "just opens cold ... Should display a clear message"): not left yet
  // (where from and when), its trip over, cancelled, or on its way with no position from it. '' while it is on the map.
  // It glides open and shut in its own box (.cd-off-wrap, over the tiles): a train leaving the map with its card open (its
  // trip over) pushed the tiles down a row in one frame (film 'train not on map open', 2026-12-05).
  function offMap(stops, nextIdx) {
    // (tools/film.mjs: the line put on and off by hand on a train on the map, window.__offMap = text or ''; the developer's page only)
    if (import.meta.env.DEV && typeof window.__offMap === 'string') return window.__offMap;
    if (!openId || lateOf?.(openId) !== undefined) return '';
    const first = stops.find(s => !momentOf(s).canceled), x = first && (first.dep ?? first.arr);
    const text = wholeCancelled(stops) ? t('offCancelled')
      : nextIdx === -1 ? t('offOver')
        : stops.indexOf(first) >= nextIdx && x && !x.actual ? t('offNotYet', stationName(first.station), time(x.estimated ?? x.planned))
          : t('offNoPosition');
    return text;
  }

  // The two tiles, the stop list and the trip line: everything that changes with the clock.
  function glance(stops, nextIdx) {
    const late = lateNow(stops);
    const lateTile = `<div class="cd-late tile ${lateClass(late)}"><b>${late === null ? '–' : minutesText(late)}</b>` +
      `<small>${t(late === null ? 'lateUnknown' : late > 0 ? 'lateNow' : late < 0 ? 'earlyNow' : 'rightNow')}</small></div>`;
    // Every known stop passed, but the trip's own end station (route.to) not reached, and the train still on the map:
    // a part of the trip is missing from the timetable (VR 2047, 2026-11-15: "Framme Herrljunga C" on the way to
    // Göteborg C). "To Göteborg C · time unknown" instead of "Arrived".
    const to = shown?.route?.to;
    if (nextIdx === -1 && to && lateOf?.(openId) !== undefined) {
      const e = stops.findLast(s => s.station === to), x = e && (e.arr ?? e.dep);
      if (!x?.actual && !x?.canceled) {
        const name = t('towardsEnd', stationName(to));
        return { tiles: lateTile + `<div class="cd-stop tile"><b class="wrap">${esc(name)}</b>` +
          `<small><span>${t('timeUnknown')}</span></small></div>`, list: '', trip: '' };
      }
    }
    if (nextIdx === -1 && wholeCancelled(stops)) {   // cancelled as a whole: never "Arrived"
      return { tiles: lateTile + `<div class="cd-stop tile"><b class="m late">${t('cancelled')}</b><small><span>${esc(stationName(stops.at(-1).station))}</span></small></div>`, list: '', trip: '' };
    }
    if (nextIdx === -1) {   // arrived
      const end = stops.findLast(s => !momentOf(s).canceled) ?? stops.at(-1), x = end.arr ?? end.dep;
      return { tiles: lateTile + `<div class="cd-stop tile"><b>${t('arrived')}</b><small><span>${esc(stationName(end.station))} ${time(x.actual)}</span></small></div>`, list: '', trip: '' };
    }
    const ahead = stops.map((s, i) => ({ s, i })).filter(({ s, i }) => i >= nextIdx && !momentOf(s).canceled);
    if (!ahead.length) return { tiles: lateTile, list: '', trip: '' };
    if (!ahead.some(a => a.s.station === target)) target = null;   // passed (or gone): back to the end station
    const goal = ahead.find(a => a.s.station === target) ?? ahead.at(-1);
    const tNow = now();
    const row = ({ s, i }) => {
      const here = i === nextIdx && standing(s), w = whenAt(s, late, here);
      return { here, w, inn: here ? t('cdHere') : inText(w.at - tNow), mark: w.kind === 'guess' ? '≈ ' : '' };
    };
    const g = row(goal);
    // "planned" as a small tag beside the minutes (Max, 2026-11-21, option l C: "to Upplands Väsby · planned" wrapped);
    // beside, not inside, the minutes: their text rolls (rollIn).
    const minutesB = `<b${(g.mark + g.inn).length > 8 ? ' class="long"' : ''}>${g.mark}${g.inn}</b>`;
    const stopTile = `<button class="cd-stop tile" type="button" aria-expanded="${picking}">` +
      (g.w.kind === 'planned' ? `<span class="cd-top">${minutesB}<span class="cd-plan">${t('planned')}</span></span>` : minutesB) +
      `<small><span>${esc(t(g.here ? 'cdAt' : 'cdTo', stationName(goal.s.station)))}</span>${icon(picking ? 'chevronUp' : 'chevronDown', 14)}</small></button>`;
    const list = picking ? `<div class="cd-pick${opening ? ' opening' : ''}"><p>${t('countDownTo')}</p><div class="cd-list">${ahead.map(a => {
      const r = row(a), on = a === goal;
      const note = a.i === nextIdx ? t(r.here ? 'stopHere' : 'nextStop') : a === ahead.at(-1) ? t('endStation') : '';
      return `<button type="button" class="cd-row${on ? ' on' : ''}" data-sig="${esc(a.s.station)}"><span class="cd-name"><b>${esc(stationName(a.s.station))}</b>` +
        `${note ? ` <small>· ${note}</small>` : ''}</span><small>${r.mark}${time(r.w.at)}</small><span class="cd-in">${r.inn}</span>${on ? icon('check', 18) : '<i></i>'}</button>`;
    }).join('')}</div></div>` : '';

    // The trip as one line, by planned time: the first stop, the train now (a filled dot), its next stop (a small ring,
    // named under it, or "At X" under the train while it stands there), and the end; a ring for the stop counted down to
    // when it is none of these. The train between its last stop and its next one, never past the next before it is
    // there (Max's phone, 2026-12-05: "looks like the train is always at the next stop. Should clearly show: departure,
    // destination, current position (no text, just dot indicating ...), next stop, relative to each other"; his pick A,
    // the dot; until then the next stop's name stood under the train's ring and nothing marked the stop itself).
    const t0 = (stops[0].dep ?? stops[0].arr).planned, t1 = (stops.at(-1).arr ?? stops.at(-1).dep).planned;
    const frac = at => (t1 > t0 ? Math.max(0, Math.min(1, (at - t0) / (t1 - t0))) : 0);
    const next = stops[nextIdx], stand = standing(next);
    const fNext = frac((next.arr ?? next.dep).planned);
    const fPrev = nextIdx > 0 ? frac((stops[nextIdx - 1].dep ?? stops[nextIdx - 1].arr).planned) : 0;
    // (between the two by the times it really has: left the last stop at (actual, or expected), due at the next (actual,
    // expected, or planned plus its lateness); never quite on the next stop's ring before it is there: a late train sat
    // on it and hid it, as before)
    const left = nextIdx > 0 ? whenAt(stops[nextIdx - 1], late, true).at : null, due = whenAt(next, late, false).at;
    const share = left !== null && due > left ? Math.max(0, Math.min(0.85, (tNow - left) / (due - left))) : 0;
    const here = stand ? fNext : fPrev + (fNext - fPrev) * share;
    const nextName = stand ? t('cdAt', stationName(next.station)) : stationName(next.station);
    const isEnd = goal === ahead.at(-1);
    const pct = f => `${(f * 100).toFixed(1)}%`;
    const atEnd = nextIdx === stops.length - 1;   // (its name is in the end's pill: no line under the bar for it)
    // (on the way, the dot stays a dot's width short of the ring ahead, the next stop's or the end's: by the times alone a
    // short last stretch put it half over the ring)
    const ahead1 = stand ? null : atEnd ? 1 : fNext;
    const at = ahead1 === null ? pct(here) : `min(${pct(here)}, calc(${pct(ahead1)} - 16px))`;
    const trip = `<div class="cd-trip${atEnd ? ' no-at' : ''}"><div class="cd-bar"><span class="cd-done" style="width:${at}"></span>` +
      `<i class="cd-first"></i>${!isEnd && goal.i !== nextIdx ? `<i class="cd-goal" style="left:${pct(frac((goal.s.arr ?? goal.s.dep).planned))}"></i>` : ''}` +
      // (the next stop's ring: not while the train stands at it, nor when it is the end, ringed already)
      `${stand || atEnd ? '' : `<i class="cd-next" style="left:${pct(fNext)}"></i>`}` +
      `<i class="cd-end${isEnd ? ' goal' : ''}"></i><i class="cd-train" style="left:${at}"></i></div>` +
      `<div class="cd-names"><span class="cd-from"><em>${esc(stationName(stops[0].station))}</em></span>` +
      (atEnd ? '' : `<b class="cd-at${goal.i === nextIdx ? ' goal' : ''}" style="--at:${pct(stand ? here : fNext)}">${esc(nextName)}</b>`) +
      `<span class="cd-to${isEnd ? ' goal' : ''}"><em>${esc(stationName(stops.at(-1).station))}</em></span></div></div>`;
    // The timeline's line where the train is: "In 4 min" to the next stop; standing there, "Leaves in 2 min".
    const nx = row({ s: next, i: nextIdx }), soon = nx.w.at - tNow < 30000;
    const nowLine = soon ? t(nx.here ? 'leavesNow' : 'arrivesNow')
      : t(`${nx.here ? 'leaves' : 'arrives'}${nx.mark ? 'About' : 'In'}`, inText(nx.w.at - tNow));
    return { tiles: lateTile + stopTile, list, trip, nowLine };
  }
  function wireGlance() {
    const b = el.querySelector('.cd-stop');
    // Closing: it slides shut first, then goes (a pick shows at once in the tile).
    const shut = () => {
      const p = el.querySelector('.cd-pick');
      if (!p || closing) { picking = false; showGlance(); return; }
      closing = true;
      p.classList.add('closing');
      setTimeout(() => { closing = false; picking = false; showGlance(); }, 180);
    };
    if (b?.tagName === 'BUTTON') b.onclick = () => { if (picking) shut(); else { picking = true; opening = true; showGlance(); opening = false; } };
    for (const r of el.querySelectorAll('.cd-row')) r.onclick = () => { target = r.dataset.sig; shut(); };
  }
  let glanceSeen = '';
  // The lateness tile (Max's picks 4 and 7, 2026-11-20): when the open train's minutes change, the number rolls to
  // the new ones and the tile pulses once. The tiles are drawn again each second something on them changes (the trip
  // bar moves often): a tile still rolling or pulsing is kept while its end state is what is drawn.
  let lateSeen = null;   // { id, m } the minutes last shown, and for which train
  function lateIn(box, oldTile, m) {
    const tile = box.querySelector('.cd-late'), b = tile?.querySelector('b');
    if (!tile) return;
    const drawn = tile.outerHTML;
    if (oldTile?._drawn === drawn) { tile.replaceWith(oldTile); return; }
    tile._drawn = drawn;
    const before = lateSeen?.id === openId ? lateSeen.m : undefined;
    lateSeen = { id: openId, m };
    if (typeof m !== 'number' || typeof before !== 'number' || before === m) return;
    b._v = before;
    const end = b.textContent;
    roll(b, m, 0, '', (n, last) => (last ? end : n === 0 ? '0 min' : minutesText(n)));
    flash(tile);
  }
  let holdGlance = 0;   // until then the tiles stay as they are (a card-to-card roll: rollIn)
  function showGlance() {
    if (closing || performance.now() < holdGlance) return;   // sliding shut: left as it is for those 0.18 s
    const stops = shown?.stops;
    const box = el.querySelector('.cd');
    if (!box || !stops?.length) return;
    const g = glance(stops, nextOf(stops));
    const late = lateNow(stops);
    // "→ Destination" beside the number, shown only when the card rests collapsed on a phone (Max, 2026-11-23: "only
    // number, operator and destination"; 2026-11-26: the name in a small accent pill on the number's line, centred on
    // it, the arrow outside the pill; src/css/train-card.css)
    const title = el.querySelector('.panel-title'), dest = stationName(stops.at(-1).station);
    let to = title?.querySelector('.ph-to');
    if (title && !to) {
      to = Object.assign(document.createElement('span'), { className: 'ph-to' });
      to.innerHTML = '<span class="ph-arr" aria-hidden="true">→</span><span class="ph-pill"></span>';
      const num = title.querySelector('strong');
      if (num) num.after(to); else title.append(to);
    }
    const pill = to?.querySelector('.ph-pill');
    if (pill && pill.textContent !== dest) pill.textContent = dest;
    const line = el.querySelector('.tl-now-text');
    if (line && g.nowLine && line.textContent !== g.nowLine) line.textContent = g.nowLine;
    // the tiles (lateness, the time to the stop, its chooser), then the page's parts (why it stands), then the trip line
    // (Max, 2026-11-23: "lateness and arrival time and disruption reason comes before the progress bar")
    const off = offMap(stops, nextOf(stops)), wrap = el.querySelector('.cd-off-wrap');
    if (wrap && wrap._t !== off) {
      // (on the card's first drawing at once; later its height glides, as the messages' box does (glideHeight): a CSS
      // transition of the box was ended at once by the sheet's measuring, the card a row lower in one frame)
      const first = wrap._t === undefined, h0 = wrap.offsetHeight;
      wrap._t = off;
      if (off) wrap.innerHTML = `<p class="cd-off">${icon('info', 16)}<span>${esc(off)}</span></p>`;   // (shut: its words stay while it glides)
      const h1 = off ? wrap.offsetHeight : 0;
      wrap._glide?.cancel();
      if (first || reduceMotion() || h0 === h1) { if (!off) wrap.innerHTML = ''; }
      else {
        wrap.style.overflow = 'clip';
        const a = wrap._glide = wrap.animate([{ height: `${h0}px`, boxSizing: 'border-box', opacity: off ? 0 : 1 }, { height: `${h1}px`, boxSizing: 'border-box', opacity: off ? 1 : 0 }], { duration: ms('fold'), easing: easing('ui') });
        a.finished.then(() => { wrap.style.overflow = ''; if (!wrap._t) wrap.innerHTML = ''; }, () => {});
      }
    }
    const html = `<div class="cd-tiles">${g.tiles}</div>${g.list}`;
    const tb = el.querySelector('.cd-tb');
    if (tb && tb._h !== g.trip) { tb.innerHTML = g.trip; tb._h = g.trip; }
    el.classList.toggle('picking', Boolean(g.list));   // the card grows while the stops ahead are listed
    if (html === glanceSeen) return;   // each second: only when something on it changed
    glanceSeen = html;
    const scrolled = box.querySelector('.cd-list')?.scrollTop;
    const oldTile = box.querySelector('.cd-late');
    box.innerHTML = html;
    lateIn(box, oldTile, late);
    const list = box.querySelector('.cd-list');
    if (list) {
      if (scrolled !== undefined) list.scrollTop = scrolled;
      else list.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
    }
    wireGlance();
  }

  // The row for a trip's end abroad (e: abroadEnds' to or from). The line to it counts as travelled once the train is
  // past the last Swedish stop (to) or past the first (from); while the train is out there and still on the map, it
  // rides on that line. The Swedish stop next to the border cancelled: the trip doesn't go there (a dotted line, the
  // reason from Trafikverket, the name crossed out).
  function abroadRow(e, nextIdx) {
    const to = e.dir === 'to', onMap = lateOf?.(openId) !== undefined;
    const done = !e.cut && (to ? nextIdx === -1 : nextIdx !== 0);
    const riding = !e.cut && onMap && (to ? nextIdx === -1 : nextIdx === 0);
    // The stretch: 48 px from the Swedish row's edge to the flag; the cuts 18 px from that edge, halfway between the
    // Swedish stop's dot and the flag.
    const H = 48, c = to ? 18 : H - 18;
    const stretch = e.cut
      ? `<svg class="ab-stretch" viewBox="0 0 30 ${H}" aria-hidden="true"><line class="ab-run" x1="15" y1="2" x2="15" y2="${H - 2}" stroke-dasharray="2 8"/></svg>`
      : `<svg class="ab-stretch" viewBox="0 0 30 ${H}" aria-hidden="true"><line class="ab-run" x1="15" y1="0" x2="15" y2="${c - 9}"/>` +
        `<line class="ab-run" x1="15" y1="${c + 9}" x2="15" y2="${H}"/><line class="ab-cut" x1="8" y1="${c - 2}" x2="22" y2="${c - 7}"/>` +
        `<line class="ab-cut" x1="8" y1="${c + 7}" x2="22" y2="${c + 2}"/></svg>`;   // (no little train slipping through: Max, 2026-11-18)
    const flag = flagSvg(e.country);
    const dot = flag ? `<span class="tl-flag">${flag}</span>` : '<span class="tl-dot"></span>';
    const sub = e.cut ? t('notRunning', (e.texts.length ? e.texts : [t('cancelledStop')]).join(' · ')) : `${t('country', e.country)} · ${t('timeUnknown')}`;
    return `<div class="tl-row abroad ${e.dir}${e.cut ? ' canceled' : ''}${done ? ' done' : ''}">` +
      `<span class="tl-time">${t(to ? 'abroadEnd' : 'abroadStart')}</span>` +
      `<span class="tl-node">${stretch}${dot}${riding ? `<span class="tl-train ab-rider">${icon('train', 17)}</span>` : ''}</span>` +
      `<span class="tl-name"><span class="ab-name">${esc(t(to ? 'towardsEnd' : 'fromStart', e.name))}</span><small>${esc(sub)}</small></span>` +
      `<span class="tl-trk"></span></div>`;
  }

  // The card for a train whose route has loaded.
  // keepScroll: a refresh; the table stays where it was scrolled to (otherwise it scrolls to the next stop).
  function draw(train, route, { keepScroll = false } = {}) {
    const scrolled = keepScroll ? el.querySelector('.panel-table')?.scrollTop : undefined;
    const infoScrolled = el.querySelector('.panel-info-box')?.scrollTop;
    const stops = stopsOf(route);
    shown.stops = stops;
    const nextIdx = nextOf(stops);

    // The trip as a timeline (the Soft look, 2026-11-15): the planned time with the minutes off under it (in their
    // colour; "est." while only expected), a dot on a line (passed: ✓; next: a ring), the station (arrival under it
    // when the train stands a while), its track; "Now · next stop X" where the train is.
    // "All places": the places between the stops, in soft boxes (one per run of passed or ahead places), a small dot on
    // the line beside each; passed ones with the planned time and the minutes off, ahead ones (worked out from the
    // route: Trafikverket lists them only once passed) the name only. The train's line goes between the two.
    const between = settings.allPlaces && places ? places(openId, route, stops) : null;
    const nowLine = `<div class="tl-now"><span></span><span class="tl-node"><span class="tl-train">${icon('train', 17)}</span></span><span class="tl-now-text"></span></div>`;
    const placeRows = (list, withNow) => {
      const parts = [];
      let run = [];
      const flush = () => {
        run.forEach((p, k) => {
          const r = p.row, m = r?.actual && r.planned ? Math.round((r.actual - r.planned) / 60000) : null;
          const edge = (k === 0 ? ' first' : '') + (k === run.length - 1 ? ' last' : '');
          // (a way not known: no places worked out from the guessed line, one quiet row instead; src/places-ahead.js)
          if (p.unknown) {
            parts.push(`<div class="tl-row place ahead way-places${edge}"><span class="tl-time"></span><span class="tl-node"><span class="tl-dot"></span></span>` +
              `<span class="tl-pbox"><span>${esc(t('wayPlaces'))}</span></span></div>`);
            return;
          }
          parts.push(`<div class="tl-row place ${p.passed ? 'passed' : 'ahead'}${edge}"><span class="tl-time"></span>` +
            `<span class="tl-node"><span class="tl-dot"></span></span><span class="tl-pbox">` +
            (p.passed ? `<b>${r?.actual ? time(r.planned) : ''}</b>` : '') + `<span>${esc(stationName(p.sig))}</span>` +
            (p.passed ? (m ? `<small class="m ${lateClass(m)}">${m > 0 ? '+' : '−'}${Math.abs(m)}</small>` : '<small></small>') : '') + `</span></div>`);
        });
        run = [];
      };
      let nowDone = !withNow;
      for (const p of list) {
        if (!p.passed && !nowDone) { flush(); parts.push(nowLine); nowDone = true; }
        if (run.length && run[0].passed !== p.passed) flush();
        run.push(p);
      }
      flush();
      if (!nowDone) parts.push(nowLine);
      return parts.join('');
    };
    // Trafikverket's notes (Max, 2026-11-13): problems first, then the rest. Each once; when it holds for only some
    // stops, they are named: "(Göteborg C)", "(from Alingsås)", "(Herrljunga, Vårgårda +3)". Only on the full card, in
    // Läget (notesBox): the problems and the cancelled stops are its warnings (red), the rest its notes. A note named by
    // its stops (not a stretch "from" or "until") is also put under each of them in the stop list (atStop).
    const cancelled = stops.filter(s => momentOf(s).canceled).map(s => stationName(s.station));
    const warn = [], notes = [], atStop = new Map();   // atStop: stop index -> [{ text, problem }]
    // ahead: a warning that still matters, at a stop not yet passed (as the compact card's red line said until
    // 2026-11-25); the red "!" by "More" is for these only (counting passed stops it was on 51 of 64 trains with a sign)
    const next = nextOf(stops);
    let ahead = wholeCancelled(stops) || next !== -1 && stops.some((s, i) => i >= next && momentOf(s).canceled);
    for (const kind of ['problems', 'notes']) {
      const at = new Map();   // text -> indices of the stops it is given at
      stops.forEach((s, i) => {
        for (const x of [s.arr, s.dep]) for (const text of x?.[kind] ?? []) {
          if (!at.has(text)) at.set(text, new Set());
          at.get(text).add(i);
        }
      });
      for (const [text, set] of at) {
        // (which doors open, "Dörr 2-13": Trafikverket files it among the problems, but it is a note: grey, not red,
        // no red "!" by "More" (Max, 2026-11-28, UI review fix 3: red is for late and for real problems))
        const problem = kind === 'problems' && !/^dörr/i.test(text);
        // ("Inställt" itself is said by the cancelled stops' names: Max, 2026-11-15, VR 2047)
        if (problem && cancelled.length && /^inställ/i.test(text)) continue;
        const idx = [...set].sort((a, b) => a - b);
        if (problem && next !== -1 && idx.at(-1) >= next) ahead = true;
        const run = idx.at(-1) - idx[0] === idx.length - 1;   // one stretch of stops in a row
        const name = i => stationName(stops[i].station);
        const from = run && idx.length >= 3 && idx.at(-1) === stops.length - 1, until = run && idx.length >= 3 && idx[0] === 0;
        const where = idx.length === stops.length ? '' : from ? t('noteFrom', name(idx[0])) : until ? t('noteUntil', name(idx.at(-1)))
          : idx.slice(0, 2).map(name).join(', ') + (idx.length > 2 ? ` +${idx.length - 2}` : '');
        (problem ? warn : notes).push(`<p class="panel-tvnote board-msg${problem ? ' problem' : ''}">${problem ? icon('warning', 15) : ''}${esc(text)}${where ? ` <span>(${esc(where)})</span>` : ''}</p>`);
        if (where && !from && !until) for (const i of idx) {
          if (!atStop.has(i)) atStop.set(i, []);
          atStop.get(i).push({ text, problem });
        }
      }
    }
    if (cancelled.length) warn.push(`<p class="panel-tvnote board-msg problem">${icon('warning', 15)}${esc(t('stopsCancelled', cancelled))}</p>`);
    // (from files more than 2 minutes old (home down, plan step 4; Max 2026-11-17: yes): when they were made, in Läget)
    laget = { warn, notes, ahead, asOf: route.asOf ?? null };

    // The stops Trafikverket took out (TODO 77; Max's pick B, 2026-11-28): a struck-through row at the old time, "Tas
    // inte i dag", put before the end of the leg not known it falls in (src/route-overlay.js wayUnknown), else by its old
    // time among the stops (a stop skipped on the same way). goneAt: stop index -> rows to put before it.
    const way = wayOf?.(openId, route) ?? null, goneAt = new Map();
    for (const g of route.changed?.gone ?? []) {
      const leg = way?.legs.find(l => l.gone.includes(g.sig));
      const from = leg ? stops.findIndex(s => s.station === leg.from) : -1;
      let at = leg ? stops.findIndex((s, k) => k > from && s.station === leg.to) : -1;
      if (at < 0) at = stops.findIndex(s => ((s.arr ?? s.dep).planned ?? 0) > g.t);
      if (at <= 0) continue;
      goneAt.set(at, (goneAt.get(at) ?? '') + `<div class="tl-row gone" data-gone="${esc(g.sig)}"><span class="tl-time">${time(g.t)}</span>` +
        `<span class="tl-node"><span class="tl-dot"></span></span><span class="tl-name">${esc(stationName(g.sig))}<small class="tl-gone">${esc(t('stopGone'))}</small></span><span class="tl-trk"></span></div>`);
    }
    const rows = stops.map((s, i) => {
      const a = s.arr, d = s.dep;
      const main = momentOf(s);
      const seen = main.actual ?? main.estimated;
      const state = main.canceled ? 'canceled' : i < nextIdx || nextIdx === -1 ? 'passed' : i === nextIdx ? 'next' : '';
      const m = seen && main.planned ? Math.round((seen - main.planned) / 60000) : null;
      // Passed: the minutes off ("+2"); ahead: the expected clock time (Max, 2026-11-15: "estimated time instead of +n
      // on upcoming stations"), both in the lateness colour.
      const offText = main.canceled ? `<small class="m late">${t('cancelledStop')}</small>`
        : !m ? '' : main.actual ? `<small class="m ${lateClass(m)}">${m > 0 ? '+' : '−'}${Math.abs(m)}</small>`
        : `<small class="m ${lateClass(m)}">${time(main.estimated)}</small>`;
      const dwell = a && d && time(a.planned) !== time(d.planned) ? `<small>${t('arr')} ${time(a.planned)}</small>` : '';
      // Passed: an accent ring with a green ✓; cancelled: a red ring with ✕ (Max, 2026-11-15).
      const dot = state === 'canceled' ? `<span class="tl-dot">${icon('close', 12, 3)}</span>`
        : state === 'passed' ? `<span class="tl-dot">${icon('check', 13, 3)}</span>` : '<span class="tl-dot"></span>';
      // Where the train is: the minutes to the next stop (or till it leaves the one it stands at), each second
      // (showGlance; Max, 2026-11-15: "Nu · nästa station X" said nothing new).
      const now = i === nextIdx && i > 0 && !between ? nowLine : '';
      // (a note of Trafikverket's about particular stops also under each of them: "Ingen påstigning" at Mora C)
      // (a train cut short: its departure here cancelled, its arrival not: "Trip ends here" under the name, in red; Max, 2026-11-28, "Fix all" on the code review's questions (TODO 78))
      const endsHere = d?.canceled && !main.canceled ? `<small class="tl-note problem">${t('tripEndsHere')}</small>` : '';
      const said = endsHere + (atStop.get(i) ?? []).map(n => `<small class="tl-note${n.problem ? ' problem' : ''}">${esc(n.text)}</small>`).join('');
      return now + (goneAt.get(i) ?? '') + `<div class="tl-row ${state}" data-sig="${esc(s.station)}"><span class="tl-time">${time(main.planned)}${offText}</span>` +
        `<span class="tl-node">${dot}</span><span class="tl-name">${esc(stationName(s.station))}${dwell}${said}</span>` +
        `<span class="tl-trk">${esc(d?.track || a?.track || '')}</span></div>` +
        (between ? placeRows(between[i], i === nextIdx - 1 && nextIdx > 0) : '');
    }).join('');
    // A trip that goes on abroad, or comes from there (src/abroad.js): one more row for that end, after the last stop
    // (before the first), the line to it broken by two cuts (Max's pick from the sketch, 2026-11-18: "B", the cuts
    // halfway between the two dots; "Just the cuts": nothing moving there), a round flag for its dot.
    const ends = abroadEnds(route, station);
    const tlRows = (ends.from ? abroadRow(ends.from, nextIdx) : '') + rows + (ends.to ? abroadRow(ends.to, nextIdx) : '');

    glanceSeen = '';
    el.innerHTML =
      head(train, route.product) +
      (stops.length
        ? `<div class="cd-off-wrap"></div><div class="cd"></div><div class="way-row-slot"></div><div class="cd cd-tb"></div>` +
          `<button class="panel-more" type="button"><span class="more"><span class="more-sign"></span>${t('allStops')}${icon('chevronDown', 16)}</span><span class="less">${t('fewerStops')}${icon('chevronDown', 16)}</span></button>` +
          '<div class="way-slot"></div><div class="tv-slot"></div>' +
          `<div class="panel-table tl"><div class="tl-head">` +
          // ("All places" back on the card, left of "Track": Max, 2026-11-23; the same setting as Settings → All places)
          `<span class="tl-all"><button type="button" class="tl-places" data-act="allplaces" aria-pressed="${Boolean(settings.allPlaces)}">${icon(settings.allPlaces ? 'check' : 'plus', 14)}${esc(t('allPlaces'))}</button></span><span>${t('track')}</span></div>${tlRows}</div>` +
          (info ? '<div class="panel-info-box"></div>' : '')
        : stateHtml('empty', t('noStops')));
    wireHead();
    // The page's own parts under the tiles (src/main.js: why it stands, Share, Add my change; 2026-11-23)
    const x = stops.length ? extra?.(openId) : null;
    if (x) { const at = el.querySelector('.cd-tb') ?? el.querySelector('.panel-more'); if (at) at.before(x); else el.append(x); }
    const more = el.querySelector('.panel-more');
    if (more) more.onclick = () => onMore(!el.classList.contains('full'));
    foldNow = null;
    wayHtml = '';
    putWay(route);
    dashLegs(way);
    putLaget();
    if (onStop) for (const row of el.querySelectorAll('.tl-row[data-sig]')) row.onclick = () => onStop(row.dataset.sig);
    showGlance();
    drawInfo();
    if (infoScrolled) el.querySelector('.panel-info-box').scrollTop = infoScrolled;
    if (scrolled !== undefined) { const box = el.querySelector('.panel-table'); if (box) box.scrollTop = scrolled; } else toNext();
  }
  // A computer's full card: what is above the stops stays, the stops (or "i"'s numbers) scroll in a box of their own
  // that fills the rest of the card, "Fewer" under it always in sight (Max's PC, 2026-11-30: "Expanded train cards should
  // always show the part above the stations, and stations are scrollable by themselves"; "Mindre ^ ... should always be
  // visible"); src/own-list.js, src/css/train-card.css; the sheet's full measured without it (src/pages/train.js atFull).
  const stopsBox = ownList(el, { box: () => el.querySelector(el.classList.contains('info') ? '.panel-info-box' : '.panel-table'),
    after: () => el.querySelector('.panel-more'), on: () => isWide() && el.classList.contains('full') });
  new MutationObserver(stopsBox.fit).observe(el, { attributes: true, attributeFilter: ['class'] });
  // Scroll the timeline (only it) so the train's place is in view; it shows only on the full card.
  function toNext(glide = false) {
    const box = el.querySelector('.panel-table'), next = el.querySelector('.tl-now') ?? el.querySelector('.tl-row.next');
    if (!box || !next) return;
    if (stopsBox.active(box)) {
      // (a list that nearly fits stays: the glide to the train moved every stop 4 px in one frame, the most it could
      // scroll; ui-sweep 'train more', 2026-11-30)
      if (box.scrollHeight - box.clientHeight < 24) return;
      const at = next.getBoundingClientRect().top - box.getBoundingClientRect().top;
      if (at > box.clientHeight - 60 || at < 0) box.scrollTo({ top: box.scrollTop + at - box.clientHeight * 0.4, behavior: glide && !reduceMotion() ? 'smooth' : 'auto' });
      return;
    }
    // In the sheet the page scrolls, not the timeline (src/stack.js): the page, so the train's place is in its middle.
    const page = el.closest('.pg');
    // (only when the train's place is below the fold: the card's head and tiles stay in view when they can)
    if (page) {
      const at = next.getBoundingClientRect().top - page.getBoundingClientRect().top;
      if (page.clientHeight && el.classList.contains('full') && at > page.clientHeight - 60) page.scrollTo({ top: page.scrollTop + at - page.clientHeight * 0.6, behavior: glide && !reduceMotion() ? 'smooth' : 'auto' });
      return;
    }
    if (box.clientHeight) box.scrollTop = next.offsetTop - box.clientHeight / 2;
  }
  let wasFull = el.classList.contains('full');
  new MutationObserver(() => {
    const full = el.classList.contains('full');
    // compact → full with "i" on: the train's own numbers drawn (drawInfo draws only on the full card). Nothing else
    // here: what is shown stays where it is and the sheet's edge reveals the rest or covers it, nothing scrolls, fades
    // or arrives (Max, 2026-11-25: "Expanding a train card redraws the portion that is already visible. Only the new
    // part should be revealed through the expanding card, not all of it slide in. Same in reverse")
    if (full && !wasFull && infoOn) requestAnimationFrame(drawInfo);
    // compact → full: once the sheet stands at its full height, the page glides down to the train's place when it is
    // below the shown edge (Max, 2026-11-28: "intended behavior as I said before is to focus on where the train is!
    // Not first station"). The grow itself stays as 2026-11-25 asked; the glide comes after it.
    if (full && !wasFull && !infoOn) settled().then(() => { if (el.classList.contains('full') && !infoOn) toNext(true); });
    wasFull = full;
  }).observe(el, { attributes: true, attributeFilter: ['class'] });

  // The way not known: the compact card's row (a tap: the full card) and the full card's box (wayText). Drawn with the
  // card (from its route, so the row is there at once and the card doesn't grow later), and again when the line's legs
  // change (wayChanged).
  let wayHtml = '', wayLegs = false;
  function putWay(route) {
    const row = el.querySelector('.way-row-slot'), box = el.querySelector('.way-slot');
    if (!row || !box) return;
    const x = wayText(wayOf?.(openId, route) ?? null, stationName);
    const html = x ? wayBox(x) + wayRow(x) : '';
    wayLegs = Boolean(x?.legs);
    if (html === wayHtml) return;
    wayHtml = html;
    box.innerHTML = x ? wayBox(x) : '';
    row.innerHTML = x ? wayRow(x) : '';
    const r = row.querySelector('.way-row');
    if (r) r.onclick = () => onMore(true);
  }
  function wayChanged(id) {
    if (id !== openId || !shown?.route) return;
    putWay(shown.route);
    dashLegs(wayOf?.(openId, shown.route) ?? null);
    putLaget();
  }
  // The stop list's line dashed over each leg not known, as on the map (Max's pick B, 2026-11-28): below the leg's
  // first stop (way-out), every row between (way-mid: the now line, places, stops taken out), above its last (way-in).
  function dashLegs(way) {
    const list = el.querySelector('.panel-table.tl');
    if (!list) return;
    for (const r of list.querySelectorAll('.way-out, .way-mid, .way-in')) r.classList.remove('way-out', 'way-mid', 'way-in');
    for (const leg of way?.legs ?? []) {
      const kids = [...list.children], from = kids.findIndex(r => r.dataset?.sig === leg.from);
      const to = from < 0 ? -1 : kids.findIndex((r, k) => k > from && r.dataset?.sig === leg.to);
      if (to < 0) continue;
      kids[from].classList.add('way-out');
      for (let k = from + 1; k < to; k++) kids[k].classList.add('way-mid');
      kids[to].classList.add('way-in');
    }
  }

  // The open train's route is drawn (main.js): with "All places" on, the places worked out from it come in.
  function placesReady(id) {
    if (settings.allPlaces && id === openId && shown?.route && shown.train?.id === openId) draw(shown.train, shown.route);
  }

  // Draw it again as it is (Settings → Language changed): no new request, the map stays as it is.
  function relabel() {
    if (!openId || !shown) return;
    if (shown.route) { draw(shown.train, shown.route, { keepScroll: true }); return; }
    el.innerHTML = head(shown.train) + stateHtml('loading', t('loadingRoute'));
    wireHead();
  }

  // Each second (src/live/status.js tick): the train's state in words ('' for nothing), e.g. "No GPS for 3 min", for
  // Läget and the sign beside "More"; and the tiles, when their minutes changed.
  function setStatus(text) {
    showGlance();
    drawInfo();
    statusText = text ?? '';
    putLaget();
  }
  // The train's state lines in Läget: its state, then the old-data note.
  const stateLines = () => [statusText, laget?.asOf && now() - laget.asOf > 2 * 60000 ? t('updatedAt', hhmm(laget.asOf)) : '']
    .filter(Boolean).map(stateLine);
  // Läget (shown only on the full card, src/css/train-card.css) and the sign beside "More": with the card, then each
  // second. While the box stays, only its state lines and its count change; it is drawn whole when it comes or goes, and
  // when it is opened or folded (again: draw it whole).
  function putLaget(again = false) {
    const slot = el.querySelector('.tv-slot'), state = stateLines();
    if (!slot || !laget) return;
    const k = laget.ahead ? 'warn' : wayLegs ? 'way' : laget.warn.length || state.length || wayHtml ? 'note' : '';
    const sign = el.querySelector('.more-sign');
    if (sign && (sign.dataset.k ?? '') !== k) { sign.dataset.k = k; sign.className = `more-sign${k ? ` ${k}` : ''}`; sign.innerHTML = signHtml(k); }
    const n = laget.warn.length + state.length + laget.notes.length;
    const box = slot.querySelector('.tv-box');
    if (box && n && !again) {
      const c = box.querySelector('.tv-n');
      if (c.textContent !== String(n)) { c.textContent = String(n); if (!notesOpen) box.querySelector('.tv-toggle').ariaLabel = t('trainStatusCount', n); }
      const st = box.querySelector('.tv-state'), html = state.join('');
      if (st && st.innerHTML !== html) st.innerHTML = html;
      return;
    }
    if (!box && !n) return;
    slot.innerHTML = n ? notesBox({ warn: laget.warn, state, notes: laget.notes }) : '';
    const fold = slot.querySelector('.tv-toggle');
    // (the row and its arrow: one button; the page is told, so the opened messages are shown at once: onFold)
    // (its box glides to its new height, as a station's messages do: the stops under it move with it, not in one jump)
    foldNow = fold ? () => {
      const box0 = el.querySelector('.tv-box'), h0 = box0?.offsetHeight;
      // (shutting: the mirror of opening, the box glides shut over its messages, which stay where they are, and the
      // title never moves; the shut box is drawn once it has; drawn shut first, the title alone stretched to the gliding
      // box's height, its colour over all of it and its words sliding up; Max, 2026-11-26: "Not symmetric with opening.
      // The title which never moves, still slides up when closed")
      if (notesOpen && box0 && laget) {
        notesOpen = false;
        const btn = box0.querySelector('.tv-toggle'), was = document.createElement('div');
        was.innerHTML = notesBox({ warn: laget.warn, state: stateLines(), notes: laget.notes });
        const shut = was.querySelector('.tv-toggle');
        btn.className = shut.className; btn.innerHTML = shut.innerHTML;   // (its arrow turned at once, as opening does)
        btn.setAttribute('aria-expanded', 'false'); btn.setAttribute('aria-label', shut.getAttribute('aria-label'));
        onFold?.(false, box0);
        glideHeight(box0, h0, btn.offsetHeight).then(() => { if (!notesOpen) putLaget(true); });
        return;
      }
      notesOpen = !notesOpen; putLaget(true);
      const box = el.querySelector('.tv-box'), h1 = box?.offsetHeight;
      // (the page told first, the box at its new height: it brings the opened messages into view from their real size)
      onFold?.(notesOpen, box);
      glideHeight(box, h0, h1);
    } : null;
    if (fold) fold.onclick = () => { if (performance.now() >= foldLetGo) foldNow(); };   // (Enter or Space: a click alone)
  }

  // The card put away with the train still open (a screen over it, Settings → Debug → Screen over a train: 'follow'),
  // and shown again; it stays up to date meanwhile.
  const hide = () => { el.hidden = true; picking = false; el.classList.remove('picking'); };
  const show = () => { if (openId) el.hidden = false; };
  // The "to …" chooser shut at once, with no glide (a map tap: the tap rules, src/stack.js).
  function closePick() {
    if (!picking && !closing) return;
    picking = false; closing = false; holdGlance = 0;
    showGlance();
  }
  const toggleFollow = () => { if (!openId || !canFollow) return; setFollowing(!following); onFollow?.(openId, following); };
  return { measureWhole: fn => stopsBox.without(fn), open, close, hide, show, setFollowing, toggleFollow, closePick, get following() { return following && canFollow; }, get canFollow() { return Boolean(openId) && canFollow; }, get number() { return number; }, get route() { return shown?.train?.id === openId ? shown.route ?? null : null; }, setStatus, relabel, wake, reroute, placesReady, wayChanged, get openId() { return openId; }, get hidden() { return el.hidden; } };
}
