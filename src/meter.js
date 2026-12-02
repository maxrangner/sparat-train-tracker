// A frame meter, only with #meter in the address (Max's weaker phone, 2026-12-01: his own phone gives the numbers the
// test browser can't): a small box in the top left corner, twice a second. Frames a second over the last 2 s, the
// slowest frames (95th percentile and the longest), the screen's own rate (from the shortest gaps between frames), how
// many times a second the map and the trains' own layer were drawn, the drawing's pixels and the graphics chip's name.
// Nothing of it runs without #meter.
//   counts(): { map, trains, light } (src/map.js drawCounts: drawings so far; light: the trains' own layer on or off)
import { screenFrame } from './frame-cap.js';

export function startMeter(counts = () => null) {
  const box = document.createElement('div');
  box.id = 'meter';
  Object.assign(box.style, { position: 'fixed', left: '6px', top: '6px', zIndex: 99, pointerEvents: 'none', padding: '4px 7px',
    borderRadius: '8px', background: 'rgba(0,0,0,.72)', color: '#fff', font: '600 11px/1.35 ui-monospace, monospace', whiteSpace: 'pre' });
  document.body.appendChild(box);

  // The graphics chip's name, when the browser tells it (a small context of its own, let go at once).
  let chip = '?';
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    chip = String(gl?.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '?').slice(0, 40);
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { /* no name */ }

  const gaps = [];   // [time, gap ms] of the last 2 s: the page's frames (held to 60 a second by the setting)
  const screenGaps = [];   // the same of the screen's own frames (src/frame-cap.js screenFrame: never held)
  let last = null, lastScreen = null, was = null, wasAt = performance.now();
  const keep = (list, t) => { while (list.length && list[0][0] < t - 2000) list.shift(); };
  const tick = (t) => {
    if (last !== null) gaps.push([t, t - last]);
    last = t;
    keep(gaps, t);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  const screenTick = (t) => {
    if (lastScreen !== null) screenGaps.push([t, t - lastScreen]);
    lastScreen = t;
    keep(screenGaps, t);
    screenFrame(screenTick);
  };
  screenFrame(screenTick);
  // (a hidden page gets no frames: the gap after it is left out)
  document.addEventListener('visibilitychange', () => { last = null; lastScreen = null; gaps.length = 0; screenGaps.length = 0; });

  setInterval(() => {
    const now = performance.now(), c = counts(), s = (now - wasAt) / 1000;
    const g = gaps.map(x => x[1]).sort((a, b) => a - b);
    const pick = q => (g.length ? g[Math.min(g.length - 1, Math.floor(q * g.length))] : 0);
    const sg = screenGaps.map(x => x[1]).sort((a, b) => a - b);
    const fps = g.length / 2, screen = sg.length > 10 ? Math.round(1000 / sg[Math.floor(0.1 * sg.length)]) : 0;
    // (a new trains layer, after a settings change, counts from 0 again)
    const per = (k) => (c && was ? Math.max(0, (c[k] - was[k]) / s).toFixed(0) : '-');
    const cv = document.querySelector('.maplibregl-canvas');
    box.textContent = [
      `${fps.toFixed(0)} fps  (screen ~${screen} Hz)`,
      `slow: ${pick(0.95).toFixed(0)} ms  worst ${(g.at(-1) ?? 0).toFixed(0)} ms`,
      `drawn/s: map ${per('map')}  trains ${per('trains')}`,
      `trains' own layer: ${c ? (c.light ? 'on' : 'off') : '-'}`,
      `${cv ? `${cv.width}x${cv.height}` : '-'} px  ×${(window.devicePixelRatio || 1).toFixed(2)}`,
      chip,
    ].join('\n');
    was = c; wasAt = now;
  }, 500);
}
