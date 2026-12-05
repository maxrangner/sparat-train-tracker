// The day, the page side (build plan part 4, 2026-11-23; Max, 2026-11-22: "map only", no cards or boards for the past).
// ☰ → The day opens a ribbon just above the search bar: the last 24 hours to now (rolling: Max, 2026-11-27, "Just
// constant rolling"; until then today from 04:00), from the first history file there is, one bar per 15-minute slot
// (how many trains were on the map, coloured by their lateness: the day's overview file, else each slot's own), a handle to
// drag back in time, play/pause, a speed slider (×1 real time, ×10, ×60, ×180, ×600; Max, 2026-11-27: "Maybe just a
// play, pause and a slider for speed? And the x, live and timeline of course") and Live back to now. A slot with no
// file is a striped gap. While it shows an earlier moment the map has a coloured frame and "14:32 · earlier today" at
// the top (where the live mark is), the trains come from src/day-trains.js (the live engine runs on underneath,
// untouched), and a tap on a train shows a small bubble (number, company, lateness then, its trip's start → end,
// Follow) instead of its card, placed by the train as the live map's label is (src/map.js labelAt: clear of the train,
// held still); several (a group) one row each, a row picks that train (src/day.js: the ring and the following, as live).
//
// Only the slots shown are fetched (the handle's slot and its neighbours, the slots a play is heading into; Max,
// 2026-11-27: load only what is needed, with feedback): the bars come from the day's overview (src/live-file.js
// daySumOf, ~2 kB), and while the moment shown waits for its file the clock says "Loading…" and its slot on the
// ribbon shimmers. Without an overview yet, the bars come as their slots
// are fetched (a day is about 3 MB packed, docs/data.md "The day"). Each file once per session (files-source.js keeps them in a store of
// their own).
//   const day = createDayView({ history, overview, stationName, now, delay, net, onMode, onClose, onPick, onGone })
//     history(from, to): src/files-source.js history(); overview(): the newest daysum file or null; stationName(sig);
//     now(): the page's clock; delay: how far the live map is drawn
//     behind (ms); net(): the rail network or null; onMode(past, picked): the map turned to an earlier moment (true)
//     or back to live (false; picked: the train picked then, or null); onClose(): the ribbon closed;
//     onPick(id): a row of a group's bubble tapped; onGone(): the picked
//     train's bubble went by itself (its history ends there).
//   day.open() / day.close() / day.live() / day.seek(T) / day.play() (play or pause; playing makes the bar compact) /
//   day.setSpeed(i) (SPEEDS[i]); day.compact: the bar in its compact stage (onCompact(on) when it changes)
//   day.tick(ts) each frame: moves the moment on while playing; true when it moved
//   day.at(T, near) the trains at T (src/day-trains.js at; near(lon, lat): only those are routed along the rails)
//   day.trail(): the picked train's trip so far as lines [[lon, lat], ...] (the same array while unchanged), or null;
//   day.trailHead(): its last piece up to the train, new each frame ([[lon, lat], ...] or null)
//   day.station(st) / day.hideStation() / day.stationShown: a station's bubble (its name, its board live only)
//   day.trails / day.tailMs() / day.tailOf(id, L): trails behind the moving trains (the bar's button; drawn by
//   src/frame.js, src/map.js setTails)
//   day.rowAt(x, y): the group bubble's row (or "+6") there, { id } or { all: true }, or null
//   day.bubble(ids, picked) / day.hideBubble() / day.placeBubble(place) / day.picked: the small bubble by a tapped
//   train (picked: that train is ringed and its bubble has Follow); place(hold, lon, lat, w, h): src/map.js labelAt
import { createDayTrains } from './day-trains.js';
import { HISTORY_MS, HISTORY_KEEP_MS, historySlot, historyCounts, daySumOf } from './live-file.js';
import { hhmm, swedishDay } from './clock.js';
import { lateClass } from './lateness.js';
import { minutesText } from './tag.js';
import { t } from './i18n.js';
import { icon } from './icons.js';
import { esc } from './html.js';
import { ticksFor } from './day-ticks.js';
import { ms, reduceMotion } from './motion.js';
import { gliding } from './label-glide.js';
import { isWide, onWideChange } from './layout.js';
import { settings, setSetting } from './settings.js';

// The play speeds: real time, then ten minutes a minute, an hour a minute, three hours a minute, ten hours a minute.
export const SPEEDS = [1, 10, 60, 180, 600];
const FIRST_SPEED = 2;                // (×60 until another is chosen, for this visit)
const BACK_FROM_LIVE = 3600000;       // play pressed at the live end: from an hour back
const AT_ONCE = 2;                    // files asked at the same time
const RETRY_MS = 30000;               // a slot just finished whose file isn't there yet: asked again this often
const FRESH_MS = 8 * 60000;           // ... for this long after its end (the fetcher writes it, then uploads it)
const AHEAD_S = 25;                   // a play fetches the slots it reaches within this many seconds
const TRAIL_MS = 200;                 // the picked train's line worked out again at most this often
// Trails (Max, 2026-11-28: "Give all moving trains a little trail that fades out after a while"; "this has to be tuned,
// and should look good at all speeds"): the same at every speed, the train's last TAIL_MAX_MS of way, which is what
// ×600 showed (Max, 2026-12-04: "They differ in length depending on rewind speed. They should all look like the trails
// at 600, independant of rewind speed."; until then as long as the speed chosen played in TAIL_WATCH_S seconds of
// watching, 2 to 40 minutes of the trains' time: ×1, ×10: 2 min; ×60: 4; ×180: 12; ×600: 40, and never longer than the
// trains' time played, so ×1 showed next to nothing). A train that went less than TAIL_MIN_M in it gets none (standing).
// They grow and fade with the time watched, not with the trains' time (Max, 2026-11-29: "Rewind trails should fade with
// time. Now they seem to stay when stopped"): after a jump (a scrub, a seek) they grow from nothing to their whole
// length in TAIL_WATCH_S seconds of play, at every speed as ×600 always did, and paused they draw back into their
// trains in TAIL_FADE_MS of watching. Their way lies in the files before the moment's: need() asks for those too.
const TAIL_WATCH_S = 4;
const TAIL_FADE_MS = 4000;
const TAIL_MAX_MS = 40 * 60000;
const TAIL_MIN_M = 50;

export function createDayView({ history, overview = async () => null, stationName = sig => sig, now, delay, net, liveOf = () => null, labelAt = null, onMode = () => {}, onClose = () => {}, onPick = () => {}, onGone = () => {}, onCompact = () => {}, canCompact = () => true }) {
  const root = document.documentElement;
  let day = null;                     // src/day-trains.js, made at the first open (the rail network is there by then)
  let shown = false, T = null, rate = 0, speed = FIRST_SPEED, lastTs = null, waiting = false, timer = null;
  let readyFns = [];   // (whenReady: waiting for the moment's file)
  // the trails' length (ms of the trains' time): grown by the play watched since the last jump, and, paused, the length
  // then and when
  let played = 0, stillFrom = null, stillLen = 0;
  // the longest trail drawn in the last frame while playing (ms of the trains' time it reaches back; Infinity: none
  // drawn since the last jump), and the one being gathered in the frame drawn now
  let drawnSpan = Infinity, passSpan = 0;
  const slots = new Map();            // slot -> { state: 'loading' | 'ok' | 'gap', n, c: { ontime, some, late, unknown }, at }
  let sum = null, sumFirst = null, sumAt = 0;   // the day's overview: slot -> { n, c } (null: none yet), its first slot, made when
  const queue = [];
  let active = 0;

  // ---------- the parts on the page ----------
  const el = document.createElement('div');
  el.id = 'day';
  el.hidden = true;
  el.setAttribute('role', 'group');
  // (a phone: a grab line on its top edge, as the sheet's: a drag down makes it the compact row, up the whole bar, a tap
  // switches; Max's phone, 2026-11-29: "Show the little draggable line on top of the card to incidcate you can drag it ...
  // With that we can remove the expand arrow in the compact view")
  el.innerHTML = '<button type="button" class="day-grab"><i></i></button><div class="day-row"><button type="button" class="day-play"></button>' +
    `<input type="range" class="day-speed" min="0" max="${SPEEDS.length - 1}" step="1" value="${FIRST_SPEED}"><output class="day-rate"></output>` +
    `<i class="day-grow"></i><button type="button" class="day-trails" aria-pressed="false">${icon('trail', 16)}<span></span></button>` +
    `<button type="button" class="day-x">${icon('close', 18)}</button></div>` +
    '<div class="day-track-row"><div class="day-track" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="100"><canvas></canvas><b class="day-handle"></b></div>' +
    '<button type="button" class="day-live"><i></i><span></span></button></div><div class="day-ticks"></div>' +
    // the compact stage while it plays (Max, 2026-11-27: "Needs a compact view stage. Most compact can remove search, and
    // thin the scroll bar"; "Yes" to its sketch): play/pause, a thin timeline a finger drags through time, ✕; the grab line
    // above brings the whole bar back (its ⌃ until 2026-11-29)
    `<div class="day-mini"><button type="button" class="day-play day-mini-play"></button><div class="day-mini-track" role="slider" tabindex="-1"><i></i><b></b></div>` +
    `<button type="button" class="day-x day-mini-x">${icon('close', 18)}</button></div>`;
  const track = el.querySelector('.day-track'), canvas = track.querySelector('canvas'), handle = track.querySelector('.day-handle');
  const shimmer = Object.assign(document.createElement('i'), { className: 'day-shimmer', hidden: true });   // the slot loading
  track.insertBefore(shimmer, handle);
  const ticksEl = el.querySelector('.day-ticks'), liveBtn = el.querySelector('.day-live');
  const miniPlay = el.querySelector('.day-mini-play'), miniTrack = el.querySelector('.day-mini-track');
  const playBtn = el.querySelector('.day-row .day-play'), speedEl = el.querySelector('.day-speed'), rateEl = el.querySelector('.day-rate');
  const trailsBtn = el.querySelector('.day-trails'), grabEl = el.querySelector('.day-grab');
  const clock = Object.assign(document.createElement('div'), { id: 'day-clock', hidden: true });
  clock.setAttribute('aria-live', 'polite');
  const frameEl = Object.assign(document.createElement('div'), { id: 'day-frame', hidden: true });
  const bubbleEl = Object.assign(document.createElement('div'), { id: 'day-bubble', className: 'day-bubble', hidden: true });
  const stationEl = Object.assign(document.createElement('div'), { id: 'day-station', className: 'day-bubble', hidden: true });
  document.body.append(frameEl, clock, el, bubbleEl, stationEl);

  // ---------- the time line ----------
  const edge = () => now() - delay;                                     // the live map's moment
  const upTo = () => historySlot(edge()) * HISTORY_MS;                  // the end of the newest finished slot
  // The oldest slot whose file is still kept (src/live-file.js historyUntil: a day after the slot's end).
  const firstSlot = () => historySlot(edge() - HISTORY_KEEP_MS);
  // The ribbon's start: a day back, or later where the files only begin later: the overview's first slot, unless the
  // slot before it has a file (a fetcher started again keeps no overview of before; those files are there, asked for
  // when shown), and the slots found to have no file.
  function startT() {
    let s = firstSlot();
    const last = historySlot(upTo()) - 1;
    if (sum && sumFirst > s && slots.get(sumFirst - 1)?.state !== 'ok') s = sumFirst;
    while (s < last && slots.get(s)?.state === 'gap') s++;
    return s * HISTORY_MS;
  }
  const lastDone = () => historySlot(upTo()) - 1;

  // ---------- the files ----------
  // (a slot that could not be read, not just missing, is asked again too, waiting as the reader does (30 s, doubling up
  // to 5 min): it stayed a striped gap until a reload; the page's clock, not the PC's, so a replay waits as it plays;
  // the code review of 2026-11-28)
  const errWait = s => Math.min(5 * 60000, RETRY_MS * 2 ** ((s.tries ?? 1) - 1)) + 1000;
  function retryable(s, slot) {
    if (s.state !== 'gap') return false;
    if (s.err) return now() - s.at > errWait(s);
    return now() - s.at > RETRY_MS && now() - (slot + 1) * HISTORY_MS < FRESH_MS + delay;
  }
  // quiet: asked again by the page itself (askFailedAgain), not by the person: the slot stays the gap it is while its
  // file is asked for (marked retrying), so a play inside that quarter is not held and the bar keeps its stripes; it
  // turns 'ok' when the file comes, or the gap again with its error and tries. Until this, each such retry made the slot
  // 'loading': the clock stopped at every one (after 31 s, 61 s, 2 min …) for as long as the request took, up to its
  // limit on a hanging line, and the bar flipped from striped to loading (the code review of 2026-12-05, after 4864923).
  // The person's own ask (a seek, a play coming to the quarter) is as it was: loading, the clock waits; also for a slot
  // being asked quietly just then (no second request).
  const quietly = new Set();   // (the slots in the queue that were asked quietly)
  function want(slot, first = false, quiet = false) {
    if (slot < firstSlot() - 1 || slot > lastDone()) return;
    const s = slots.get(slot);
    if (s?.retrying) { if (!quiet) slots.set(slot, { state: 'loading' }); return; }
    if (s && s.state !== 'gap') return;
    if (s && !retryable(s, slot)) return;
    const i = queue.indexOf(slot);
    if (!quiet) quietly.delete(slot);
    else if (i < 0) quietly.add(slot);
    if (i >= 0) { if (!first) return; queue.splice(i, 1); }
    if (first) queue.unshift(slot); else queue.push(slot);
    pump();
  }
  function pump() {
    while (active < AT_ONCE && queue.length) {
      const slot = queue.shift();
      active++;
      const was = slots.get(slot), quiet = quietly.delete(slot) && was?.state === 'gap';
      const tries = was?.err ? (was.tries ?? 1) + 1 : 1;
      slots.set(slot, quiet ? { ...was, retrying: true } : { state: 'loading' });
      history(slot * HISTORY_MS, slot * HISTORY_MS).then(({ slots: got = [] }) => {
        const x = got[0];
        if (x?.rows) { day.add(x); slots.set(slot, { state: 'ok', ...statsOf(x.rows) }); if (T !== null) draw(); }
        else slots.set(slot, { state: 'gap', at: now(), ...(x?.error ? { err: true, tries } : {}) });
      }).catch(() => slots.set(slot, { state: 'gap', at: now(), err: true, tries }))
        .finally(() => {
          active--; stepWalk(); if (shown) draw();
          if (readyFns.length && (T === null || ready(T))) { const fns = readyFns; readyFns = []; for (const fn of fns) fn(); }
          pump();
        });
    }
  }
  // A slot's bar: its trains, by their lateness at their last point in it (counted as the fetcher counts the overview).
  function statsOf(rows) {
    const [n, ontime, some, late, unknown] = historyCounts(rows);
    return { n, c: { ontime, some, late, unknown } };
  }
  // The day's overview: the newest the fetcher has made (its name comes with the live file, so this is cheap to ask);
  // the slot before its first is asked once (startT).
  let sumAsking = false;
  function takeOverview() {
    if (sumAsking) return;
    sumAsking = true;
    overview().then((f) => {
      if (!f?.slots) return;
      const m = daySumOf(f);
      if (!m.size) return;
      const had = sumFirst;
      sum = m; sumFirst = Math.min(...m.keys()); sumAt = f.t ?? 0;
      if (had !== sumFirst && sumFirst > firstSlot()) want(sumFirst - 1);
      if (shown) draw();
    }).catch(() => {}).finally(() => { sumAsking = false; });
  }
  // What the moment needs: its slot and the one before (a train's last point may be there) and after (its next).
  function need(at) {
    const s = historySlot(at);
    const ahead = rate ? historySlot(Math.min(upTo() - 1, at + rate * AHEAD_S * 1000)) : s + 1;
    for (let k = ahead; k >= s - 1; k--) want(k, true);
    // (nearest first: the slot itself ends up at the front)
    want(s, true);
    // (the trails reach TAIL_MAX_MS back at every speed, 2026-12-04: the files their way is in, after the moment's own)
    if (settings.dayTrails) for (let k = s - 2; k >= historySlot(at - TAIL_MAX_MS); k--) want(k);
  }
  const ready = at => { const st = slots.get(historySlot(at))?.state; return st === 'ok' || st === 'gap'; };
  // Each second while open: the overview's newest (with none, the whole day as before), and the slots that failed.
  // (no whole day fetched when there is no overview yet: every fetcher makes one since 0.9.0, and right after a page's
  // start or a fetcher's restart three misses fetched ~3 MB; the code review of 2026-11-28. Without one the bars come as
  // their slots are fetched.)
  // A slot whose file could not be read is asked again by itself once its wait is over (errWait), the moment's own
  // first, and the picture fills in when it comes: until 2026-12-05 only a seek there asked again, so one failed
  // request (a phone in a tunnel for ten seconds) left a striped hole with no trains for the rest of the visit (the
  // review before version 1, r1-4). Only those: a slot with no file (the server said so) stays a gap, asked again
  // only by retryable's rule for a slot just finished.
  function askFailedAgain() {
    const here = T === null ? null : historySlot(T);
    const due = [...slots].filter(([slot, s]) => s.state === 'gap' && s.err && !s.retrying && retryable(s, slot)).map(([slot]) => slot);
    for (const slot of due) want(slot, slot === here, true);   // (quietly: want)
  }
  function keepUp() { takeOverview(); askFailedAgain(); }

  // ---------- the moment ----------
  let wasPast = false, closing = false;
  // Rewind is total on a phone while its bar is open, at live too (Max's phone, 2026-11-29: "you should NOT be able to
  // open train cards ... Rewind mode is total, even if not rewinded yet"): a train tapped at live gets the same bubble
  // (liveOf), and back to live (Live, a play's end) the picked train keeps its bubble and is followed on; its card comes
  // only as the bar closes. A computer: as before (back to live, its card).
  const totalAtLive = () => shown && !closing && !isWide();
  function setMode(past) {
    const was = wasPast;
    wasPast = past;
    root.classList.toggle('day-past', past);
    frameEl.hidden = !past;
    clock.hidden = !past;
    const keep = !past && totalAtLive();
    const pick = keep ? null : picked;   // (back to live: the train picked then, src/day.js follows it on live if it is there)
    if (!past && !keep) { hideBubble(); hideStation(); }
    // (a station's bubble kept across Live, either way: its words for now; it said "board: live only" at live too,
    // Max's question 5 of 2026-11-29)
    else if (station && was !== past) showStation(station);
    if (was !== past || closing) onMode(past, pick);
  }
  function seek(at, { keep = false } = {}) {
    if (!day) return;
    const end = upTo();
    if (at >= end - 1000) { live(); return; }
    T = Math.max(startT(), at);
    if (!keep) rate = 0;
    played = 0; stillFrom = null; drawnSpan = Infinity;   // (a jump: the trails grow again from nothing)
    need(T);
    setMode(true);
    draw();
  }
  // Compact while it plays, on a phone only (Max, 2026-11-27: "I did NOT want those changes for pc. That was a phone
  // conversation"): pressing play makes it so, the grab line (a drag up, a tap) or Live brings the whole bar back, and
  // a drag down on it makes it compact again, playing or not; pausing leaves it as it is. onCompact(): src/day.js places the bar and steps the search card and chips away.
  let compact = false;
  function setCompact(on) {
    if (compact === on) return;
    compact = on;
    // (in its place at once, both ways: gliding, the row slid through the map where the search bar had just gone)
    root.classList.add('day-snap');
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('day-snap')));
    el.classList.toggle('compact', on);
    root.classList.toggle('day-compact', on);
    grabEl.setAttribute('aria-label', t(on ? 'dayWhole' : 'dayCompact'));
    onCompact(on);
    draw();
  }
  onWideChange(() => { if (isWide()) setCompact(false); });   // (turned into a computer's width: the whole bar)
  function live() {
    setCompact(false);
    rate = 0; waiting = false;
    T = null;
    setMode(false);
    draw();
  }
  // Play from the moment shown (at the live end: from an hour back), or pause.
  function play() {
    if (!day) return;
    if (rate) { rate = 0; draw(); return; }
    const at = Math.max(startT(), T ?? edge() - BACK_FROM_LIVE);
    const from = T === null ? 0 : tailMs();   // (on again: the trails go on from the length they had drawn back to)
    rate = SPEEDS[speed]; lastTs = null;
    seek(at, { keep: true });
    played = from;
    // (only at Home at rest: over an open page Play hid it; the code review of 2026-11-28)
    if (!isWide() && canCompact()) setCompact(true);
  }
  // A new speed: at once while playing.
  function setSpeed(i) {
    speed = Math.max(0, Math.min(SPEEDS.length - 1, Math.round(i)));
    if (rate) rate = SPEEDS[speed];
    draw();
  }
  function tick(ts) {
    if (T === null || !rate) { lastTs = null; return false; }
    const dt = lastTs === null ? 0 : Math.min(1000, ts - lastTs);   // (a tab back after a while: no leap)
    lastTs = ts;
    // Waiting for the file the moment is in: the clock holds (the map would be empty otherwise).
    if (!ready(T)) { need(T); return false; }
    const next = T + dt * rate;
    if (next >= upTo() - 1000) { live(); return true; }
    if (historySlot(next) !== historySlot(T)) need(next);
    played = Math.min(TAIL_MAX_MS, played + dt * TAIL_MAX_MS / (TAIL_WATCH_S * 1000));   // (by the time watched: at ×600 the trains' time played, as before)
    T = next;
    // (the handle, the clock and the thin line with the trains, 10 times a second: once a second the clock jumped 10
    // minutes at a time at ×600, out of step with the trains; found 2026-11-30)
    if (ts - drawnAt >= DRAW_PLAYING_MS) { drawnAt = ts; draw(); }
    return dt > 0;
  }
  const DRAW_PLAYING_MS = 100;
  let drawnAt = 0;

  // The trails' length now (ms of the trains' time): what has grown since the last jump, the same at every speed; paused,
  // it draws back to nothing in TAIL_FADE_MS of watching.
  function tailMs() {
    const full = played;
    if (rate) { stillFrom = null; return full; }
    const t = performance.now();
    // (from the longest trail on the screen, not from a length none of them has: with the file before the moment's
    // missing or not in yet, or a day's first quarter, every trail starts where the known way starts, and since
    // 2026-12-04 (40 minutes at every speed) the draw-back then began with seconds in which nothing moved)
    if (stillFrom === null) { stillFrom = t; stillLen = Math.min(full, drawnSpan); }
    const left = stillLen * Math.max(0, 1 - (t - stillFrom) / TAIL_FADE_MS);
    if (!left) played = 0;
    return left;
  }

  // ---------- drawing ----------
  const css = name => getComputedStyle(root).getPropertyValue(name).trim();
  let W = 0, H = 0;
  function draw() {
    if (!shown) return;
    const r = track.getBoundingClientRect();
    const dpr = Math.min(2, devicePixelRatio || 1);
    if (Math.round(r.width) !== W || Math.round(r.height) !== H) {
      W = Math.round(r.width); H = Math.round(r.height);
      canvas.width = W * dpr; canvas.height = H * dpr;
    }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const t0 = startT(), t1 = edge(), end = upTo(), span = Math.max(1, t1 - t0);
    const x = at => ((at - t0) / span) * W;
    const pad = 4, top = 6, base = H - pad, full = base - top;
    // A slot's counts: its own file's when fetched, else the overview's.
    const bar = s => { const v = slots.get(s); return v?.state === 'ok' ? v : sum?.get(s) ?? null; };
    let most = 1;
    for (let s = historySlot(t0); s * HISTORY_MS < end; s++) { const v = bar(s); if (v) most = Math.max(most, v.n); }
    const col = { ontime: css('--c-ontime'), some: css('--c-some'), late: css('--c-late'), unknown: css('--c-unknown') };
    const line = css('--line') || '#ccc', muted = css('--muted') || '#888';
    for (let s = historySlot(t0); s * HISTORY_MS < end; s++) {
      const a = x(s * HISTORY_MS) + 0.5, b = x((s + 1) * HISTORY_MS) - 0.5, w = Math.max(1, b - a), st = slots.get(s)?.state, v = bar(s);
      // (no file: found so, or not in the overview though it covers the slot)
      const gap = !v && (st === 'gap' || (sum && s >= sumFirst && (s + 1) * HISTORY_MS <= sumAt && st !== 'loading'));
      if (!v && !gap) {
        g.fillStyle = line; g.fillRect(a, base - 3, w, 3);
      } else if (!v) {
        g.save(); g.beginPath(); g.rect(a, top, w, full); g.clip();
        g.strokeStyle = muted; g.globalAlpha = 0.55; g.lineWidth = 1.2;
        for (let k = -full; k < w + full; k += 5) { g.beginPath(); g.moveTo(a + k, base); g.lineTo(a + k + full, top); g.stroke(); }
        g.restore();
      } else {
        let y = base;
        const h = Math.max(3, full * (v.n / most));
        for (const k of ['ontime', 'some', 'late', 'unknown']) {
          if (!v.c[k]) continue;
          const hk = h * (v.c[k] / v.n);
          g.fillStyle = col[k]; g.fillRect(a, y - hk, w, hk);
          y -= hk;
        }
      }
    }
    // The hours under it, and midnight as a line through it (src/day-ticks.js)
    const { ticks: marks, midnight } = ticksFor(t0, t1, W, { yesterday: t('dayYesterdayTick'), today: t('dayTodayTick'), now: t('dayNow') });
    if (midnight !== null) { g.fillStyle = css('--ink') || '#000'; g.globalAlpha = 0.85; g.fillRect(Math.round(midnight) - 1, 0, 2, H); g.globalAlpha = 1; }
    // Not in the files yet (the slot running now, and the live map's moment): the live end, in the accent.
    const live0 = x(end);
    g.fillStyle = css('--accent'); g.globalAlpha = 0.18; g.fillRect(live0, top, Math.max(2, W - live0), full); g.globalAlpha = 1;
    // The moment shown waiting for its file: its slot shimmers (and the clock says so).
    waiting = T !== null && !ready(T);
    shimmer.hidden = !waiting;
    if (waiting) {
      const s = historySlot(T);
      shimmer.style.left = `${Math.max(0, x(s * HISTORY_MS)).toFixed(1)}px`;
      shimmer.style.width = `${Math.max(6, x((s + 1) * HISTORY_MS) - Math.max(0, x(s * HISTORY_MS))).toFixed(1)}px`;
    }
    // The handle: the moment shown, or at the live end.
    const hx = T === null ? W : Math.max(0, Math.min(W, x(T)));
    handle.style.transform = `translateX(${hx.toFixed(1)}px)`;
    handle.classList.toggle('live', T === null);
    track.setAttribute('aria-valuenow', String(Math.round((hx / Math.max(1, W)) * 100)));
    track.setAttribute('aria-valuetext', T === null ? t('dayLive') : hhmm(T));
    const cls = m => (m.kind === 'now' ? 'now' : m.kind === 'yesterday' || m.x < 10 ? `first${m.kind === 'yesterday' ? ' day' : ''}` : m.kind === 'today' ? 'day' : '');
    const ticksHtml = marks.map(m => `<span${cls(m) ? ` class="${cls(m)}"` : ''} style="left:${m.x.toFixed(1)}px">${esc(m.text)}</span>`).join('');
    if (ticksEl.innerHTML !== ticksHtml) ticksEl.innerHTML = ticksHtml;
    // the buttons and the clock
    const playing = rate > 0;
    for (const b of [playBtn, miniPlay]) if (b.dataset.on !== String(playing)) { b.dataset.on = String(playing); b.innerHTML = icon(playing ? 'pause' : 'play', 18); b.setAttribute('aria-label', t(playing ? 'dayPause' : 'dayPlay')); }
    if (compact) {   // (its thin timeline: the moment's place on the whole span)
      const pct = `${((T === null ? 1 : Math.max(0, Math.min(1, (T - t0) / span))) * 100).toFixed(2)}%`;
      miniTrack.style.setProperty('--at', pct);
    }
    playBtn.setAttribute('aria-pressed', String(playing));
    if (Number(speedEl.value) !== speed) speedEl.value = String(speed);
    const word = `×${SPEEDS[speed]}`;
    if (rateEl.textContent !== word) rateEl.textContent = word;
    speedEl.setAttribute('aria-valuetext', word);
    speedEl.style.setProperty('--f', String(speed / (SPEEDS.length - 1)));
    const tr = String(settings.dayTrails);
    if (trailsBtn.getAttribute('aria-pressed') !== tr) { trailsBtn.setAttribute('aria-pressed', tr); trailsBtn.classList.toggle('on', settings.dayTrails); }
    liveBtn.classList.toggle('on', T === null);
    liveBtn.setAttribute('aria-pressed', String(T === null));
    showClock();
  }
  function showClock() {
    if (T === null) return;
    const text = `${hhmm(T)} · ${t(swedishDay(T) === swedishDay(edge()) ? 'dayEarlier' : 'dayYesterday')}${rate ? ` · ×${rate}` : ''}${waiting || walking() ? ` · ${t('loading')}` : ''}`;
    if (clock.textContent !== text) clock.textContent = text;
  }
  function relabel() {
    el.setAttribute('aria-label', t('theDay'));
    track.setAttribute('aria-label', t('dayDrag'));
    el.querySelector('.day-x').setAttribute('aria-label', t('dayClose'));
    el.querySelector('.day-mini-x').setAttribute('aria-label', t('dayClose'));
    grabEl.setAttribute('aria-label', t(compact ? 'dayWhole' : 'dayCompact'));
    miniTrack.setAttribute('aria-label', t('dayDrag'));
    speedEl.setAttribute('aria-label', t('daySpeed'));
    delete playBtn.dataset.on;   // (its name again in the new language)
    liveBtn.lastElementChild.textContent = t('dayLive');
    trailsBtn.lastElementChild.textContent = t('dayTrails');
    trailsBtn.setAttribute('aria-label', t('dayTrailsAria'));
    liveBtn.setAttribute('aria-label', t('dayBackLive'));
    draw();
  }

  // ---------- the finger, the keys, the buttons ----------
  // The whole bar's timeline and the compact row's thin one: a finger (or mouse) down on it goes to that moment and
  // drags through time, as the whole bar's (a drag pauses, as there). The thin one moves only once the finger has moved
  // DRAG_PX: a tap on it does nothing (⌃ brings the whole bar).
  const DRAG_PX = 6;
  const scrubber = (bar, { slack = 0 } = {}) => {
    const atX = clientX => { const r = bar.getBoundingClientRect(), t0 = startT(); return t0 + ((clientX - r.left) / Math.max(1, r.width)) * (edge() - t0); };
    let dragging = null, x0 = 0, moved = false;
    bar.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      bar.setPointerCapture(e.pointerId);
      dragging = e.pointerId; x0 = e.clientX; moved = !slack; bar.classList.add('held');
      if (moved) seek(atX(e.clientX));
    });
    bar.addEventListener('pointermove', (e) => {
      if (dragging !== e.pointerId) return;
      if (!moved && Math.abs(e.clientX - x0) < slack) return;
      moved = true;
      seek(atX(e.clientX));
    });
    const let_ = (e) => { if (dragging !== e.pointerId) return; dragging = null; bar.classList.remove('held'); };
    bar.addEventListener('pointerup', let_);
    bar.addEventListener('pointercancel', let_);
    bar.addEventListener('click', e => e.stopPropagation());
  };
  scrubber(track);
  // A finger (or the mouse) on the bar: what would move the bar waits until it lifts (whenLetGo), so nothing moves from
  // under it (Max, 2026-11-30: scrubbing from live into the past made the whole UI move; on a phone a page open then
  // closed and the bar slid away to the bottom under the finger)
  let pressing = 0, letGo = null;
  el.addEventListener('pointerdown', () => { pressing++; }, true);
  const lift = () => {
    if (!pressing) return;
    pressing = 0;
    const fn = letGo; letGo = null;
    if (fn) fn();
  };
  addEventListener('pointerup', lift, true);
  addEventListener('pointercancel', lift, true);
  function whenLetGo(fn) { if (pressing) letGo = fn; else fn(); }
  scrubber(miniTrack, { slack: DRAG_PX });
  track.addEventListener('keydown', (e) => {
    const k = e.key, step = (e.shiftKey ? 60 : 5) * 60000;
    if (k === 'End') { e.preventDefault(); live(); return; }
    if (k === 'Home') { e.preventDefault(); seek(startT()); return; }
    if (k !== 'ArrowLeft' && k !== 'ArrowRight' && k !== 'ArrowDown' && k !== 'ArrowUp') return;
    e.preventDefault(); e.stopPropagation();
    const back = k === 'ArrowLeft' || k === 'ArrowDown';
    seek((T ?? edge()) + (back ? -step : step));
  });
  playBtn.addEventListener('click', (e) => { e.stopPropagation(); play(); });
  miniPlay.addEventListener('click', (e) => { e.stopPropagation(); play(); });
  el.querySelector('.day-mini-x').addEventListener('click', (e) => { e.stopPropagation(); close(); });
  // The grab line (a phone): a drag of GRAB_PX up or down, or a quick flick, makes the bar whole or compact; a tap
  // switches. From the finger, not the click (a click after a tap that moved the bar lands elsewhere: src/tap.js).
  const GRAB_PX = 24, GRAB_TAP_PX = 10, GRAB_FLICK = 0.3;   // (px/ms)
  const toCompact = on => { if (on ? canCompact() : true) setCompact(on); };
  let grab = null;
  grabEl.addEventListener('pointerdown', (e) => {
    e.preventDefault(); e.stopPropagation();
    grabEl.setPointerCapture(e.pointerId);
    grab = { id: e.pointerId, y0: e.clientY, t0: performance.now(), done: false };
  });
  grabEl.addEventListener('pointermove', (e) => {
    if (!grab || grab.id !== e.pointerId || grab.done) return;
    const dy = e.clientY - grab.y0;
    if (dy <= -GRAB_PX && compact) { grab.done = true; toCompact(false); }
    else if (dy >= GRAB_PX && !compact) { grab.done = true; toCompact(true); }
  });
  const grabEnd = (e) => {
    if (!grab || grab.id !== e.pointerId) return;
    const g = grab;
    grab = null;
    if (g.done || e.type === 'pointercancel') return;
    const dy = e.clientY - g.y0, v = Math.abs(dy) / Math.max(1, performance.now() - g.t0);
    if (Math.abs(dy) < GRAB_TAP_PX) toCompact(!compact);
    else if (v > GRAB_FLICK) toCompact(dy > 0);
  };
  grabEl.addEventListener('pointerup', grabEnd);
  grabEl.addEventListener('pointercancel', grabEnd);
  grabEl.addEventListener('click', e => e.stopPropagation());
  grabEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toCompact(!compact); } });
  speedEl.addEventListener('input', () => setSpeed(Number(speedEl.value)));
  liveBtn.addEventListener('click', (e) => { e.stopPropagation(); live(); });
  // (turned on at an earlier moment: the files the trails' way is in, need())
  trailsBtn.addEventListener('click', (e) => { e.stopPropagation(); setSetting('dayTrails', !settings.dayTrails); if (T !== null) need(T); draw(); });
  el.querySelector('.day-x').addEventListener('click', (e) => { e.stopPropagation(); close(); });
  // (the ribbon is over the map: its touches are its own)
  for (const type of ['pointerdown', 'wheel', 'touchstart']) el.addEventListener(type, e => e.stopPropagation(), { passive: true });

  // ---------- the bubble over a tapped train ----------
  // pick: the one train tapped (ringed and always followed: src/day.js), its label: company, number, lateness then, and
  // its trip's start → end (Max, 2026-11-27: no time, it is at the top; no Follow, "just follow whatever train is
  // selected"); else a group's trains, a row each, a tap on a row picks it.
  let bubbleIds = null, bubbleAll = null, bubbleFor = null, bubbleW = null, bubbleH = null, picked = null, bubbleHtml = null;
  // (a train at the moment shown, or live while the bar is open at live: { id, number, brand, late, start, end, lon, lat });
  // the picked one also where it isn't running then: held at its end stop (or its first, before it starts), its bubble
  // and ring kept there, so a scrub back finds it still picked (Max, 2026-11-29: "When rewinding to the end of a train,
  // it gets deselected ... Same before"); live, at its last place on the live map
  let lastLive = null;   // { id, p }: the picked train's last live place
  function placeAt(id) {
    if (T === null) {
      if (!shown) return null;
      const p = liveOf(id);
      if (p && id === picked) lastLive = { id, p };
      return p ?? (id === picked && lastLive?.id === id ? { ...lastLive.p, stale: true, held: 'after' } : null);
    }
    const p = day.placeOf(id, T);
    if (id === picked) {
      // (while the moment's file comes, where it was last drawn: it went to its last point loaded, maybe hours away, and
      // the camera jumped there and back; found 2026-11-30)
      if (p) lastPast = { id, p };
      else if (!ready(T) && lastPast?.id === id) return lastPast.p;
      else if (!ready(T) && lastLive?.id === id) return { ...lastLive.p, stale: true };   // (picked at live, just taken back)
    }
    return p ?? (id === picked ? day.heldOf(id, T) : null);
  }
  let lastPast = null;   // { id, p }: the picked train's last place at an earlier moment
  const minuteNow = () => Math.floor((T ?? now()) / 60000);
  const hold = { side: 'down', sideAt: 0, held: null };   // where it sits by its train (src/map.js labelAt)
  function bubble(ids, pick = null) {
    if (!day || (T === null && !shown) || !ids?.length) { hideBubble(); return; }
    const same = bubbleIds && bubbleIds[0] === ids[0] && !bubbleEl.hidden;   // (its words again: it stays where it is)
    picked = pick;
    bubbleAll = ids;
    bubbleIds = ids.slice(0, 4);
    const rows = bubbleIds.map(placeAt).filter(Boolean);
    // (the moment's file still coming: kept as it is, a train picked at live taken back in time; src/day-view.js placeAt)
    if (!rows.length && T !== null && !ready(T) && !bubbleEl.hidden) return;
    if (!rows.length) { hideBubble(); return; }
    const row = p => `${p.brand ? `<span class="co">${esc(p.brand)}</span>` : ''}<b>${esc(String(p.number))}</b>` +
      `<span class="m ${lateClass(p.late)}">${p.late === null || p.late === undefined ? esc(t('dayLateUnknown')) : esc(minutesText(p.late))}</span>`;
    const p0 = rows[0], ends = picked && (p0.start || p0.end) ? `${p0.start ? stationName(p0.start) : '…'} → ${p0.end ? stationName(p0.end) : '…'}` : '';
    // (written and measured again only when its words changed: at ×600 the minute turns 10 times a second, 2026-12-02)
    const html = (picked ? `<div class="db-row">${row(rows[0])}</div>${ends ? `<div class="db-ends">${esc(ends)}</div>` : ''}`
      : rows.map(p => `<button type="button" class="db-row db-pick" data-id="${esc(String(p.id))}">${row(p)}</button>`).join('')) +
      // (the rest: "+6" opens them all in a list, src/day.js tapBubble; Max's phone, 2026-12-02: "+6, and those trains
      // are not selectable", groups of 30 seen)
      (ids.length > bubbleIds.length ? `<button type="button" class="db-more db-all">+${ids.length - bubbleIds.length}</button>` : '');
    const sameWords = html === bubbleHtml && bubbleEl.classList.contains('picked') === Boolean(picked) && !bubbleEl.hidden;
    if (!sameWords) { bubbleEl.innerHTML = html; bubbleHtml = html; }
    bubbleEl.classList.toggle('picked', Boolean(picked));
    if (picked && T !== null && walk?.id !== picked) startWalk(picked);
    bubbleEl.hidden = false;
    bubbleFor = minuteNow();
    if (!sameWords) bubbleW = null;   // (measured again where it is placed)
    if (!same) { hold.held = null; hold.g = null; }
    if (!placing) { placing = true; try { placeBubble(); } finally { placing = false; } }   // (in its place from its first frame)
  }
  let placing = false;   // (placeBubble builds it again each new minute: not placed twice over)
  // The picked train's whole trip so far (Max, 2026-11-27: "Either all or nothing"): its earlier slots are fetched, newest
  // first, one at a time, until one it isn't in (or no file, or the oldest kept); meanwhile the clock says Loading and
  // no line shows. ~40 kB a slot packed (a 3-hour trip ~0.5 MB), each once a session.
  // After a seek past where it was picked, the slots between are fetched too (else the line broke there; the code
  // review of 2026-11-28).
  let walk = null;   // { id, s (the next slot to look at), done, top (the slot it was picked in) }
  function startWalk(id) { const at = T === null ? historySlot(upTo()) : historySlot(T); walk = { id, s: at - 1, done: false, top: at }; stepWalk(); }
  const noFileAt = s => slots.get(s)?.state === 'gap' || (sum && s >= sumFirst && !sum.has(s) && (s + 1) * HISTORY_MS <= sumAt);
  // the first slot between the picked one and the moment not fetched yet (asked for), or null
  function forwardGap() {
    if (!walk || T === null) return null;
    for (let s = walk.top + 1; s < historySlot(T); s++) {
      const st = slots.get(s)?.state;
      if (st === 'ok' || noFileAt(s)) continue;
      if (st !== 'loading') want(s, true);
      return s;
    }
    return null;
  }
  function stepWalk() {
    if (!walk || !day) return;
    if (walk.done) { if (forwardGap() === null && shown) draw(); return; }
    for (;;) {
      const s = walk.s, st = slots.get(s)?.state;
      const noFile = st === 'gap' || (sum && s >= sumFirst && !sum.has(s) && (s + 1) * HISTORY_MS <= sumAt);
      if (s < firstSlot() || noFile || (st === 'ok' && !day.inSlot(walk.id, s))) { walk.done = true; if (shown) draw(); return; }
      if (st !== 'ok') { want(s, true); return; }   // (asked for: pump() steps on when it has come)
      walk.s--;
    }
  }
  const walking = () => Boolean(picked && walk && (!walk.done || forwardGap() !== null));
  // The line for the map: worked out again when its files change, else at most every TRAIL_MS (the line's end follows
  // the train); null while its earlier slots come, or when no train is picked.
  // Up to the train's last point only: worked out again when it passes a point (or the files change, or a way was left
  // straight for want of time: then at most every TRAIL_MS); its last piece up to the train is trailHead(), every frame
  // (Max, 2026-11-28: it "fills in in large sections leaving gaps behind the trains rythimcally").
  let trailKey = null, trailLines = null, trailAt = 0, trailShown = null, trailShownFor = null;
  function trail() {
    if (!picked || T === null || !day || walking()) { trailKey = null; trailLines = null; trailShown = null; return null; }
    const upTo = day.pointBefore(picked, T);
    if (upTo === null) { trailKey = null; trailLines = null; trailShown = null; return null; }
    const key = `${picked}|${day.slots.length}|${upTo}`, now = performance.now();
    if (!(key === trailKey && (!trailLines?.partial || now - trailAt < TRAIL_MS))) {
      trailKey = key; trailAt = now;
      trailLines = day.trailOf(picked, upTo, { budgetMs: 6 });
      // (shown only with every piece along the rails, not straight first: while a way waits, this train's last whole
      // line stays, or none; the code review of 2026-11-28)
      if (!trailLines.partial) trailShown = trailLines;
      else if (trailShown && trailShownFor !== picked) trailShown = null;
      trailShownFor = picked;
    }
    return trailShown;
  }
  // The trail's last piece, from the train's last point to where it is drawn now: [[lon, lat], ...] or null.
  const trailHead = () => (picked && T !== null && day && !walking() && trailShown ? day.headOf(picked, T) : null);
  function hideBubble() { bubbleIds = null; picked = null; walk = null; bubbleEl.hidden = true; hold.held = null; hold.g = null; }
  bubbleEl.addEventListener('click', (e) => {
    e.stopPropagation();
    const row = e.target.closest('.db-pick');
    if (row) onPick(bubbleIds.find(id => String(id) === row.dataset.id) ?? row.dataset.id);
  });
  for (const type of ['pointerdown', 'wheel', 'touchstart']) bubbleEl.addEventListener(type, e => e.stopPropagation(), { passive: true });
  // The bubble's row (or its "+6") at a point on the screen: { id } or { all: true }, or null. Its rows let the fingers
  // through to the map (a pinch on them zooms the map; Max's phone, 2026-12-02: "finger zooming on the card is not
  // possible, so the pill blocks most of the map view"): the map's tap asks here first (src/day.js tapBubble).
  function rowAt(x, y) {
    if (bubbleEl.hidden || picked || !bubbleIds) return null;
    for (const b of bubbleEl.querySelectorAll('button')) {
      const r = b.getBoundingClientRect();
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
      return b.classList.contains('db-all') ? { all: true } : { id: bubbleIds.find(id => String(id) === b.dataset.id) ?? b.dataset.id };
    }
    return null;
  }
  // Each frame and each camera move: by its (first) train's place now, as the live map's label sits by its train (under
  // it first, else above or beside it, where no station's name is; held still on whole device pixels: src/map.js
  // labelAt), its words as of the moment. Kept on the screen across (up or down) by moving along, its arrow still at
  // the train.
  // (labelAt: the map's placing, handed in, so a bubble is placed the moment it is shown: a group's bubble was shown
  // where the last bubble had been until the map moved, Max's phone, 2026-11-30: "pressing a label 'n trains' the popup
  // appears where ever the LAST popup appeared"; a station's before any frame had placed one, in the top left corner)
  function placeBubble(place = labelAt) {
    if (station && place) {
      place(stationHold, station.lon, station.lat, station.w, station.h, false);
      put(stationEl, stationHold, station.w);
      glideOn();
    }
    if (!bubbleIds || !place) return;
    // (a group's bubble by its first train that has a place: it went with its first train's trip, the others still running)
    const p = picked ? placeAt(picked) : bubbleIds.map(placeAt).find(Boolean);
    if (!p && T !== null && !ready(T)) return;   // (its file still coming: held where it is)
    if (!p) { const was = picked; hideBubble(); if (was) onGone(); return; }
    if (bubbleFor !== minuteNow()) { placing = true; try { bubble(bubbleAll, picked); } finally { placing = false; } }
    if (bubbleW === null) { bubbleW = bubbleEl.offsetWidth; bubbleH = bubbleEl.offsetHeight; }
    place(hold, p.lon, p.lat, bubbleW, bubbleH);
    put(bubbleEl, hold, bubbleW);
    glideOn();
  }
  // (a bubble on its way round its train, src/label-glide.js: placed again next frame, the camera and its train maybe
  // still)
  let glideAsked = false;
  function glideOn() {
    if (glideAsked || !(gliding(hold.g) || gliding(stationHold.g))) return;
    glideAsked = true;
    requestAnimationFrame(() => { glideAsked = false; placeBubble(); });
  }
  // A bubble (el, w wide) where its hold says, its arrow on that side.
  function put(bel, h, w) {
    if (!bel.classList.contains(`s-${h.side}`)) {
      bel.classList.remove('s-down', 's-up', 's-right', 's-left');
      bel.classList.add(`s-${h.side}`);
    }
    const { x, y } = h.shown ?? h.held, across = h.side === 'down' || h.side === 'up';
    const moving = gliding(h.g);
    if (moving !== bel.classList.contains('gliding')) bel.classList.toggle('gliding', moving);
    const left = across ? Math.max(8, Math.min(innerWidth - w - 8, x)) : x;
    bel.style.transform = `translate(${left}px, ${y}px)`;
    // its arrow at the train: across, where the train is along it; beside, at its middle
    const ax = across ? Math.round(Math.max(14, Math.min(w - 14, x + w / 2 - left))) : null;
    const axText = ax === null ? '' : `${ax}px`;
    if (bel.style.getPropertyValue('--ax') !== axText) { if (ax === null) bel.style.removeProperty('--ax'); else bel.style.setProperty('--ax', axText); }
  }

  // ---------- a station tapped at an earlier moment ----------
  // Its name and that its board is for live only, in a bubble by it like a train's, instead of its page (Max,
  // 2026-11-28: the "Only live" page had "no way back from this screen except dismissing the train you have"). The
  // picked train, its bubble and the following stay. st: { name, lon, lat } (where its ring is drawn) or null.
  let station = null;
  const stationHold = { side: 'down', sideAt: 0, held: null };
  function showStation(st) {
    if (!day || (T === null && !shown) || !st || st.lon === null || st.lon === undefined) { hideStation(); return; }
    // (at live its name alone: the board is live, only not shown while Rewind is open)
    stationEl.innerHTML = `<div class="db-ends">${esc(st.name ?? '')}</div>${T === null ? '' : `<small>${esc(t('dayBoardLive'))}</small>`}`;
    stationEl.hidden = false;
    station = { sig: st.sig, name: st.name, lon: st.lon, lat: st.lat, w: stationEl.offsetWidth, h: stationEl.offsetHeight };
    stationHold.held = null; stationHold.g = null;
    placeBubble();
  }
  function hideStation() { station = null; stationEl.hidden = true; stationHold.held = null; stationHold.g = null; }
  for (const type of ['pointerdown', 'wheel', 'touchstart']) stationEl.addEventListener(type, e => e.stopPropagation(), { passive: true });

  // ---------- open and close ----------
  function open() {
    if (!day) day = createDayTrains({ net: net() });
    if (shown) return;
    shown = true;
    el.hidden = false;
    // (it fades in where it is, already in its place: ☰'s menu went at once, src/nav-menu.js; a phone's at once, as the
    // search bar it takes the place of goes at once: faded in, the bottom was empty map for two frames; film 'rewind
    // open', 2026-11-29)
    if (!reduceMotion() && isWide()) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms('fold') * 0.6, easing: 'linear' });
    root.classList.add('day-open');
    relabel();
    keepUp();
    // the live end moves on; a slot that has just finished comes when it is there
    timer = setInterval(() => { if (!document.hidden) { keepUp(); draw(); } }, 1000);
  }
  function close() {
    if (!shown) return;
    closing = true;
    live();
    closing = false;
    setCompact(false);
    shown = false;
    el.hidden = true;
    root.classList.remove('day-open');
    clearInterval(timer);
    onClose();
  }

  return {
    el, open, close, live, seek, play, setSpeed, tick, relabel, draw, bubble, hideBubble, placeBubble, trail, trailHead, whenLetGo, rowAt,
    get pressed() { return pressing > 0; },
    station: showStation, hideStation,
    refreshBubble() { if (bubbleIds) { bubble(bubbleAll, picked); placeBubble(); } },
    // Rewind's trails: on (the button in the bar), their length now (ms of the trains' time), a train's
    get trails() { return Boolean(settings.dayTrails); },
    tailMs,
    // (paused with trails still drawing back: src/frame.js draws them each frame then, not 4 times a second)
    get tailsFading() { return Boolean(settings.dayTrails && T !== null && !rate && stillFrom !== null && performance.now() - stillFrom < TAIL_FADE_MS && stillLen > 0); },
    tailOf(id, L, thinDeg = 0) {
      const line = day && T !== null ? day.tailOf(id, T, L, TAIL_MIN_M, thinDeg) : null;
      // (one of the whole length asked for: no limit, the draw-back starts from the length grown to)
      if (line) { const span = day.tailSpan >= L - 1 ? Infinity : day.tailSpan; if (span > passSpan) passSpan = span; }
      return line;
    },
    // (src/frame.js, after a frame's trails: the longest of them, for the draw-back's start, tailMs)
    tailsDone() { if (rate) drawnSpan = passSpan || Infinity; passSpan = 0; },   // (no trail in view: no limit)
    get stationShown() { return Boolean(station); },
    at: (at, near) => (day ? day.at(at, { near, budgetMs: 6 }) : []),   // (6 ms a frame for new ways along the rails)
    placeOf: id => (day && T !== null ? placeAt(id) : null),     // (one train at the moment shown; the picked one held where it isn't running)
    // The picked train where it is held at live (gone from the live map): src/day.js keeps following it there
    heldLive: id => (T === null && id === picked && lastLive?.id === id ? { ...lastLive.p, stale: true, held: 'after' } : null),
    get isOpen() { return shown; },
    get compact() { return compact; },
    expand: () => setCompact(false),
    get past() { return T !== null; },
    get waiting() { return T !== null && !ready(T); },   // (the moment's file still coming)
    // fn() once the moment's file is in (at once when it is, or at live)
    whenReady(fn) { if (T === null || ready(T)) fn(); else readyFns.push(fn); },
    get moment() { return T; },
    get rate() { return rate; },
    get speed() { return SPEEDS[speed]; },
    get picked() { return picked; },
    get bubbleShown() { return Boolean(bubbleIds); },
    // A train's company and trip ends at the moment shown (the computer's label under the mouse, src/map.js hoverMore)
    aboutOf(id) { const p = day && T !== null ? day.placeOf(id, T) : null; return p && { company: p.brand ?? '', ends: p.start || p.end ? `${p.start ? stationName(p.start) : '…'} → ${p.end ? stationName(p.end) : '…'}` : '' }; },
    // For the checks (tools/day-check.mjs): what each slot holds and the ribbon's span.
    state: () => ({ open: shown, T, rate, waiting, start: startT(), upTo: upTo(), edge: edge(),
      slots: Object.fromEntries([...slots].map(([s, v]) => [s, v.state])), trains: day?.size ?? 0,
      overview: sum ? [...sum.keys()] : null, side: bubbleIds ? hold.side : null, walking: walking(), compact }),
  };
}
