// The day (src/day-view.js): the ribbon above the search bar, the map at an earlier moment, made the first time ☰ →
// The day is opened. Only the page reading the fetcher's files has the day's history; elsewhere a note says so. Also the
// map's free part: above the sheet, and above the ribbon while it is open (the slider and the map's buttons ride on it).
//
// A train tapped at an earlier moment is picked and always followed (Max, 2026-11-27: "just follow whatever train is
// selected"): ringed, the map follows it at once, its label (instead of the card) says its company, number, lateness
// then and its trip's start → end, and a line shows where it has been; zoom, turn and tilt keep following, a drag
// moves where it is held, dragged off the screen it is let go (src/map.js); another train tapped is picked instead; a
// tap on the map lets it go. Back to live (Live, ×, a play's end) it goes on as live: its
// card, followed, when it is on the map then.
//
// createDay({ map, panel, panelEl, stack, frame, feeds, net, fromFiles, now, drawDelay, buzz, openTrain, stationName }) -> { view
//   (null until opened), past, toggle(), tap(id) (a tap on the map at an earlier moment: true when it was The day's),
//   bubble(ids) (a group tapped), station(sig) (a station tapped: its bubble), back() (Esc's step: its bubble, then the ribbon at Home at rest), held(), pad(h)
//   (the sheet's resting height came) }; stack and feeds are getters; openTrain(id) -> bool: its live card, followed.
import { createDayView } from './day-view.js';
import { isWide } from './layout.js';
import { START_KEYS } from './start-chips.js';
import { t } from './i18n.js';

const SQUEEZE = { over: 74, slider: 190, room: 52 };   // the scale slider (74 px over the sheet, 190 tall) goes when it would reach the live mark

export function createDay({ map, panel, panelEl, stack, frame, feeds, net, fromFiles, now, drawDelay, startAt = () => null, buzz = () => {}, openTrain = () => false, openList = () => {}, stationName = sig => sig, stationAt = () => null, liveOf = () => null, routeOf = async () => null }) {
  let view = null, sheetPad = 0;
  // Its taps: at an earlier moment, and on a phone also at live while the bar is open (Max's phone, 2026-11-29:
  // "Rewind mode is total, even if not rewinded yet"; src/day-view.js setMode). A computer at live: the live map's own.
  const mine = () => Boolean(view?.past || (view?.isOpen && !isWide()));
  // A live train's trip ends for its bubble: its route, asked once (src/trafikverket.js fetchRoute, as its card does)
  const ends = new Map();   // id -> { start, end } | 'asking'
  function live(id) {
    const p = liveOf(id);
    if (!p) return null;
    const e = ends.get(id);
    if (!e) {
      ends.set(id, 'asking');
      routeOf(id).then((r) => { ends.set(id, { start: r?.from ?? null, end: r?.to ?? null }); if (view?.picked === id) view.refreshBubble(); })
        .catch(() => ends.set(id, { start: null, end: null }));
    }
    return { ...p, start: e?.start ?? null, end: e?.end ?? null };
  }

  // A computer: the bar inside the search card, under the search box (src/css/day.css; Max, 2026-11-27: "always sit on
  // top where it is when active"); a phone: on its own, on the sheet's top edge.
  function place() {
    const root = document.documentElement, inside = Boolean(view?.isOpen) && isWide() && !view.compact;
    const head = document.querySelector('#sheet .sh-head'), el = view?.el;
    if (el && inside && el.parentElement !== head) head.append(el);
    if (el && !inside && el.parentElement !== document.body) document.body.insertBefore(el, document.getElementById('day-bubble'));
    root.classList.toggle('day-in', inside);
    const was = root.style.getPropertyValue('--day-in'), now = inside ? `${el.offsetHeight}px` : '0px';
    if (now !== was) { root.style.setProperty('--day-in', now); stack()?.headChanged?.(); }
    return inside;
  }
  function pad() {
    const inside = place(), root = document.documentElement;
    // (a phone at Home: the bar alone at the bottom, no search bar under it (Max's phone, 2026-11-29: "When rewind is
    // active, dont show search bar on phone"); a page or the search opening brings the sheet back, the bar on it)
    const st0 = stack();
    const bare = Boolean(view?.isOpen) && !isWide() && st0?.top() === 'home' && !st0.searching;
    root.classList.toggle('day-bare', bare);
    // (a phone with a chip's page open (Statistik, Sparade, Störningar): the page instead of the bar, which waits faded
    // out at the bottom, its room given up, and fades back in place as the page closes; Max's phone, 2026-11-30:
    // "pressing statistics or the outer pills shows the rewind bar on top. They should display instead of the rewind bar,
    // then appear again when they are dismissed"; src/css/day.css)
    const aside = Boolean(view?.isOpen) && !isWide() && START_KEYS.includes(st0?.top()) && !st0.searching;
    root.classList.toggle('day-aside', aside);
    const h = view?.isOpen && !inside && !aside ? view.el.offsetHeight : 0;
    root.style.setProperty('--ribbon-h', !isWide() && h ? `${h}px` : '0px');
    root.style.setProperty('--day-h', `${h}px`);   // (the pills step past it: src/css/day.css)
    // (not while the card's "to …" chooser is open: it shuts back to the same height, and the map stays still)
    const st = stack();
    const choosing = panelEl.classList.contains('picking') && panel.openId && !panel.hidden && st?.top() === `train:${panel.openId}`;
    const below = view?.compact || bare ? h : sheetPad + h;   // (compact, or a phone at Home: the bar alone at the bottom, the sheet stepped away)
    if (!choosing) map.setSheet(below);
    root.classList.toggle('scale-squeezed', innerHeight - (!isWide() ? below : 0) - SQUEEZE.over - SQUEEZE.slider < SQUEEZE.room);
  }
  addEventListener('resize', () => { if (view?.isOpen) { pad(); view.draw(); } });

  // ---------- the picked train ----------
  // (always followed while picked, Max 2026-11-27: "just follow whatever train is selected"; dragged off the screen it is
  // let go)
  // (while the moment's file comes, its last place: a train picked at live taken back in time isn't let go)
  // (and where it isn't running, at its end stop: src/day-view.js placeAt; live, its last place on the live map)
  // (its last place kept across a new follow: a train picked at live, then the first scrub back into a moment whose
  // file was still coming, had none and was let go; found 2026-11-30)
  // (only a train that has no place any more is let go; the camera taken elsewhere, dragged off the screen or My location,
  // only stops following, as live: a tap on the train or its bubble follows it again; Max's phone, 2026-11-30: a picked
  // train "zoomed in, it disappeared")
  let last = null;   // { id, p }
  let groupList = null;   // the group bubble's trains: [{ id, label, company }] (its "+6": all of them in a list)
  const follow = (id) => {
    map.follow(() => { const p = frame.placeNow(id) ?? view?.heldLive(id); if (p) last = { id, p }; return p ?? (view?.waiting && last?.id === id ? last.p : null); },
      (why) => { if (why === 'lost') unpick(); }, { jumpFar: true });
  };
  // A tap on the map by the picked train (its ring, its grey see-through model that has no dot, its bubble, which lets
  // taps through): followed again, not let go.
  function byPicked(at) {
    const id = view?.picked;
    if (!id || !at) return false;
    const b = document.getElementById('day-bubble')?.getBoundingClientRect();
    if (b && b.width && at.x >= b.left - 6 && at.x <= b.right + 6 && at.y >= b.top - 6 && at.y <= b.bottom + 6) return true;
    const p = frame.placeNow(id) ?? view?.heldLive(id);
    if (!p) return false;
    const q = map.project(p.lon, p.lat);
    return Math.hypot(q.x - at.x, q.y - at.y) <= 30;
  }
  // A tap on empty map lets the picked train go once no second tap follows: the first tap of a double tap (a zoom) let it
  // go (Max's phone, 2026-11-30)
  const DOUBLE_MS = 320;
  let letGo = null;
  function pick(id) {
    buzz();
    view.hideStation();
    map.select(id);
    view.bubble([id], id);
    // (no place for it at that moment, no bubble: nothing picked, not a ring and a follow on nothing; the code review of
    // 2026-11-28)
    if (view.picked !== id) { map.select(null); return; }
    follow(id);
    stack().guard();   // (the browser's back lets it go: src/back.js)
  }
  function unpick() {
    if (view?.picked) { map.unfollow(); map.select(null); }
    view?.hideBubble();
  }

  function make() {
    view = createDayView({ history: (a, b) => feeds().history(a, b), overview: () => feeds().fileOf('daysum').catch(() => null), stationName, now, delay: drawDelay, net, liveOf: live, labelAt: (...a) => map.labelAt(...a),
      onMode(past, picked) {
        frame.invalidate(!past);   // (back to live: the live trains at once, from the next frame)
        // (a train picked at live and followed: still followed at the earlier moment, its place from there)
        // (a computer: a train opened at live with its own card, not Rewind's bubble; the card goes, the train is
        // picked at the earlier moment, its bubble and ring, followed; it was let go, Max's PC, 2026-11-29: "When in
        // rewind and at live, pressing a train and scrubbing back always loses the train")
        if (past) {
          const top = stack().top(), carded = !view.picked && top?.startsWith('train:') ? top.slice(6) : null;
          const back = () => {
            if (!view.past) return;   // (live again before the finger lifted)
            stack().home(0);
            if (view.picked) follow(view.picked);
            // (once the moment's file is in: picked before, it had no place there and was dropped; still earlier, nothing
            // picked meanwhile, no page opened)
            else if (carded) view.whenReady(() => { if (view.past && !view.picked && stack().top() === 'home') pick(carded); });
            else map.unfollow();
          };
          // (a phone with a page open: it closes, and the bar takes the sheet's place, when the finger lifts off the bar,
          // not from under it; a computer's bar stays where it is anyway: src/css/day.css)
          if (!isWide() && stack().top() !== 'home') view.whenLetGo(back); else back();
        }
        else {
          if (picked) { map.unfollow(); map.select(null); }
          const top = stack().top();
          if (top && stack().pageDef(top)?.kind === 'onlylive') stack().replace(top);
          // (the train picked then goes on as live: its card, followed, when it is on the map now)
          if (picked) openTrain(picked);
        }
        map.sunUpdate(true);
        map.pastLabels(past);
      },
      onPick: pick,
      canCompact: () => { const st = stack(); return st.top() === 'home' && st.level === 0 && !st.searching; },
      onCompact: () => pad(),
      onGone() { map.unfollow(); map.select(null); },
      onClose: pad });
    // (its bubble kept by its train as the camera moves, before the map draws: as the live label, src/map.js)
    // (in the map's 'move' call the stations' names are still where the frame before put them: the bubbles keep their side
    // there and the frame's own call chooses it; after a quick drag a bubble hopped round its train and glided back, as
    // the live label did until 2026-12-01; Max, 2026-12-02: "Fix all"; tools/day-check.mjs)
    const keepSide = (hold, lon, lat, w, h, ring = true) => map.labelAt(hold, lon, lat, w, h, ring, false);
    map.onMove(() => view.placeBubble(keepSide));
    // (the computer's label under the mouse, at an earlier moment: the company and the trip's ends too)
    map.hoverMore(id => (view.past ? view.aboutOf(id) : null));
    // (a page or the search opening while it is compact, a station tapped on the map: the whole bar and the search card
    // back, or the page would open unseen)
    stack().onSettled?.(() => { const st = stack(); if (view.compact && (st.top() !== 'home' || st.level > 0 || st.searching)) view.expand(); });
    // (__dayPick: a train picked as a tap on the map does, its follow too; the check's own picks with view.bubble left
    // the follow on the train before, which let the new one go where the old one wasn't running)
    if (import.meta.env.DEV) { window.__day = view; window.__dayPick = pick; }   // (tools/day-check.mjs)
  }
  return {
    get view() { return view; },
    get past() { return Boolean(view?.past); },
    // (the map's taps are Rewind's: src/main.js)
    get taps() { return mine(); },
    // (open: the shop window waits; src/shop-window.js)
    get busy() { return Boolean(view?.isOpen || view?.past); },
    toggle() {
      if (!fromFiles || !feeds()?.history) { map.note(t('dayNeedsFiles')); return; }
      if (!view) make();
      if (view.isOpen) { view.close(); return; }
      stack().home(0);
      // (in its place from its first frame: on a phone at the bottom now, not gliding down from the search bar's top)
      const root = document.documentElement;
      root.classList.add('day-snap');
      requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('day-snap')));
      view.open();
      // (a moment to start at instead of live: planned maintenance, src/main.js rewindFrom)
      const at = startAt();
      if (at) view.seek(at);
      pad();
      stack().guard();   // (the browser's back closes it: src/back.js)
    },
    // A tap on the map at an earlier moment (src/main.js onTrainTap): a train picks it (and follows it); nothing lets
    // the train go. false: not The day's (live, or nothing of it shown).
    tap(id, at = null) {
      if (!mine()) return false;
      if (letGo) { clearTimeout(letGo); letGo = null; if (!id) return true; }   // (the second tap of a double tap: a zoom)
      if (!id && stack()?.pinching) return true;   // (a tap the phone made of a pinch's lifting finger: nothing let go)
      if (id) { pick(id); return true; }
      if (view.picked && byPicked(at)) { if (!map.following) follow(view.picked); return true; }
      if (view.stationShown) { view.hideStation(); return true; }   // (the station's bubble first: the train stays)
      if (view.bubbleShown) { letGo = setTimeout(() => { letGo = null; unpick(); }, DOUBLE_MS); return true; }
      return false;
    },
    // A station tapped at an earlier moment: its bubble (src/day-view.js station), not its page. false: live.
    station(sig) {
      if (!mine()) return false;
      buzz();
      view.station(stationAt(sig));
      stack().guard();   // (the browser's back takes it away: src/back.js)
      return true;
    },
    // A group tapped at an earlier moment: a row each in the bubble (a row picks that train), four at most and "+6": all
    // of them in the list live's "N trains" opens (list: [{ id, label, company }], src/map.js onGroupTap).
    bubble(list) { unpick(); groupList = list; view.bubble(list.map(x => x.id)); stack().guard(); },
    // A tap on the map where the group bubble's row is (its rows let the fingers through, for a pinch: src/day-view.js
    // rowAt): that train picked, or "+6": the whole list. false: not on a row.
    tapBubble(at) {
      if (!mine() || !at || !view?.bubbleShown || stack()?.pinching) return false;
      const hit = view.rowAt(at.x, at.y);
      if (!hit) return false;
      if (!hit.all) { pick(hit.id); return true; }
      const list = groupList;
      unpick();
      // (a row: the list goes, the train picked; Rewind closed meanwhile: its live card)
      if (list?.length) openList(list, (id) => { stack().home(0); if (mine()) pick(id); else openTrain(id); });
      return true;
    },
    back() {
      if (view?.stationShown) { view.hideStation(); return true; }
      if (view?.bubbleShown) { unpick(); return true; }
      const st = stack();
      if (view?.isOpen && st.top() === 'home' && !st.searching && st.level === 0) { view.close(); return true; }
      return false;
    },
    held: () => Boolean(view?.bubbleShown || view?.stationShown || view?.isOpen),
    pad(h) { sheetPad = h; pad(); },
    // (a page came, or the search: on a phone the search bar comes back under the bar, or goes again at Home)
    sync() { if (view?.isOpen) pad(); },
    relabel() { view?.relabel(); },
    draw() { view?.draw(); },
  };
}
