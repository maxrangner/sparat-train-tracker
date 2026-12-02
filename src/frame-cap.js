// Settings → At most 60 frames a second (Max, 2026-12-02: "2 as a toggle in settings"): the whole page's frames held to
// 60 a second on a faster screen, the map's own included (its camera moves, its drawing), not only the trains' work: the
// first try capped only src/frame.js, and the map still drew at 120 while panning (Max's meter, 2026-12-02: "60 fps mode
// does not work according to the #meter").
// Every requestAnimationFrame of the page (MapLibre asks the window's at each call) goes through here: while the setting
// is on, the callbacks asked for wait together for the screen's next frame due (60 a second on average: on a 120 Hz screen
// every other one, at 90 Hz two of three; on a 60 Hz screen every frame, as without), and run there with its time. Off,
// each goes straight to the browser's.
//   capFrames(on: () => bool)   once, before the map is made
//   screenFrame(cb)             the browser's own, never held (src/meter.js: the screen's rate beside the page's)
let browserFrame = null;
export const screenFrame = cb => (browserFrame ?? window.requestAnimationFrame)(cb);
export function capFrames(on) {
  const raf = window.requestAnimationFrame.bind(window), caf = window.cancelAnimationFrame.bind(window);
  browserFrame = raf;
  const waiting = new Map();   // own id -> callback (the setting on)
  const real = new Map();      // own id -> the browser's id (the setting off)
  let next = 1, ticking = false, nextAt = 0;
  const tick = (ts) => {
    if (!waiting.size) { ticking = false; return; }
    if (ts < nextAt - 2) { raf(tick); return; }   // (2 ms early still counts: the screen's frames jitter)
    nextAt = Math.max(nextAt + 1000 / 60, ts);
    ticking = false;
    const due = [...waiting.values()];
    waiting.clear();                               // (those asked for while these run: the next frame due)
    for (const cb of due) {
      try { cb(ts); } catch (e) { setTimeout(() => { throw e; }); }   // (one's error doesn't stop the others, as the browser's)
    }
  };
  window.requestAnimationFrame = (cb) => {
    const id = next++;
    if (!on()) {
      real.set(id, raf((ts) => { real.delete(id); cb(ts); }));
      return id;
    }
    waiting.set(id, cb);
    if (!ticking) { ticking = true; raf(tick); }
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    if (waiting.delete(id)) return;
    const r = real.get(id);
    if (r !== undefined) { real.delete(id); caf(r); }
  };
}
