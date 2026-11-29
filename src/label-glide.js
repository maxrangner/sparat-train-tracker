// A label going to another side of its point glides there instead of popping (Max, 2026-11-29: "Labels pop to their
// optimal location. Have them move smoothly into place"): the trains' labels, the picked train's, Rewind's bubbles and
// the stations' names (src/map.js, src/day-view.js). What glides is the label's offset from its point, so it keeps
// riding with a moving train while it goes round it.
//   glide(g, side, v, now) -> the offset to draw now (an array of numbers, as v)
//     g: the label's own state ({} at first, kept with it); side: where it goes now; v: its offset there (any numbers
//     the owner draws it by: pixels, a percentage of its own size); now: performance.now()
//   gliding(g) -> true while it is on its way (its pointer hidden then; the owner draws again next frame)
import { reduceMotion, speed } from './motion.js';

export const GLIDE_MS = 220;
const ease = t => 1 - (1 - t) ** 3;   // (quick away, settling in)
// (window.__glideSlow: this many times slower, for close-up pictures; dev only)
const slow = () => (import.meta.env?.DEV && globalThis.window?.__glideSlow) || 1;

export function glide(g, side, v, now = performance.now()) {
  if (g.shown && g.side !== undefined && side !== g.side && !reduceMotion() && g.shown.length === v.length) {
    g.d = v.map((x, i) => g.shown[i] - x);
    g.t0 = now;
  }
  g.side = side;
  let k = 0;
  if (g.d) {
    const t = (now - g.t0) / (GLIDE_MS * speed() * slow());
    if (t >= 1) g.d = null; else k = 1 - ease(t);
  }
  g.shown = g.d ? v.map((x, i) => x + g.d[i] * k) : v;
  return g.shown;
}
export const gliding = g => Boolean(g?.d);
