// Rewind's stutter with a still camera (Max's PC, 2026-11-29: "In rewind with the camera stationary, some trains stutter
// when moving"): Rewind played on a computer's page with the fetcher's files, the camera still, and every painted frame
// the moving trains' places on the screen as they were sent to the map (window.__last3d, src/frame.js). Each train's
// steps frame by frame: a frame it stood still between two moving ones (a held frame), a step much longer than its
// usual (a jump), and a step off to the side of its way (a snap onto the rails). Prints the counts and the worst trains.
//   node tools/rewind-probe.mjs [--files /fetcher/] [--speed 2] [--seconds 6] [--zoom 11] [--phone] [--at <min>] [--labels]
// --at: the moment that many minutes after the history's start (default 90 min before now). --labels (2026-11-30, Max:
// "When zoomed out in rewind, the labels pop and teleport A LOT"): the far-out labels the map draws each frame (the
// train-labels layer: a train's or a group's), how often one appears or goes, and how many come and go within a second
// (a flicker); measured in a run of its own (the map's question each frame costs time). Frame times: the median, the
// 95th percentile and the frames over 25 ms, in every run.
// (with npm run dev and a fetcher serving the files: docs/running.md). Measures only: not run by tools/check.mjs.
// Not measured: what the screen finally shows (the map draws the dots on its own thread, a frame or so later).
import { launch, sleep, PHONE } from './lib/browser.mjs';
import { waitForMap, until, toRest, openMenu } from './lib/screen.mjs';

const args = process.argv.slice(2), opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const AT = opt('--at', null), LABELS = args.includes('--labels');
const FILES = opt('--files', '/fetcher/'), SPEED = Number(opt('--speed', 2)), SECONDS = Number(opt('--seconds', 6)), ZOOM = Number(opt('--zoom', 11));
const size = args.includes('--phone') ? PHONE : { width: 1400, height: 900, deviceScaleFactor: 1 };
const browser = await launch();
try {
  const p = await waitForMap(browser, { files: FILES, view: `${ZOOM}/59.33/18.06`, size });
  await sleep(3000);
  await toRest(p); await openMenu(p); await p.click('#open-day');
  await until(p, () => Boolean(window.__day?.state().overview?.length), 20000);
  await p.evaluate((sp, at) => { const s = window.__day.state(); window.__day.seek(at === null ? s.edge - 90 * 60000 : s.start + at * 60000);
    const el = document.querySelector('#day .day-speed'); el.value = String(sp); el.dispatchEvent(new Event('input', { bubbles: true })); }, SPEED, AT === null ? null : Number(AT));
  await until(p, () => !window.__day.state().waiting, 15000);
  await sleep(1500);
  await p.evaluate(() => window.__day.play());
  await sleep(1500);   // (its first files and ways)
  const cdp = await p.createCDPSession(); await cdp.send('Performance.enable');
  const metric = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  const m0 = await metric();
  const rec = await p.evaluate((secs, labels) => new Promise((done) => {
    const frames = [], t0 = performance.now();
    const f = (ts) => {
      const m = window.__map, list = window.__last3d ?? [];
      const shown = labels ? m.queryRenderedFeatures({ layers: ['train-labels'] }).map(f => (f.properties.cluster ? `g:${f.properties.point_count}@${f.geometry.coordinates.map(c => c.toFixed(2)).join(',')}` : String(f.properties.id))) : null;
      frames.push({ ts, sent: list, shown, pts: labels ? new Map() : new Map(list.filter(x => x.v > 3).map(x => { const q = m.project([x.lon, x.lat]); return [x.id, [q.x, q.y]]; })) });
      if (performance.now() - t0 < secs * 1000) requestAnimationFrame(f);
      else {
        // (back as plain arrays: a Map doesn't cross)
        let sends = 0;
        for (let i = 1; i < frames.length; i++) if (frames[i].sent !== frames[i - 1].sent) sends++;
        done({ shown: labels ? frames.map(x => x.shown) : null, n: frames.length, sends, ms: frames.at(-1).ts - frames[0].ts, gaps: frames.slice(1).map((x, i) => Math.round(x.ts - frames[i].ts)),
          trains: [...new Set(frames.flatMap(x => [...x.pts.keys()]))].map(id => [id, frames.map(x => x.pts.get(id) ?? null)]) });
      }
    };
    requestAnimationFrame(f);
  }), SECONDS, LABELS);
  const m1 = await metric(), per = k => ((m1[k] - m0[k]) / ((m1.Timestamp - m0.Timestamp) || 1) * 100).toFixed(0);
  console.log(`main thread busy: tasks ${per('TaskDuration')} %, scripts ${per('ScriptDuration')} %, layout ${per('LayoutDuration')} %, style ${per('RecalcStyleDuration')} %`);
  await p.evaluate(() => window.__day.play());
  // each train: its steps; held = 0 px between moving steps; jump = over 2.5x its median step; side = a step's sideways part
  // over 1.5 px against the way of the steps around it
  const out = [];
  for (const [id, pts] of rec.trains) {
    const steps = [];
    for (let i = 1; i < pts.length; i++) if (pts[i] && pts[i - 1]) steps.push([pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]]);
    if (steps.length < 30) continue;
    const len = steps.map(([x, y]) => Math.hypot(x, y)), moving = len.filter(l => l > 0.05).sort((a, b) => a - b);
    if (moving.length < 10) continue;
    const med = moving[Math.floor(moving.length / 2)];
    if (med < 0.3) continue;   // (barely moving on the screen)
    let held = 0, jump = 0, side = 0;
    for (let i = 1; i < len.length - 1; i++) {
      if (len[i] <= 0.05 && len[i - 1] > 0.05 && len[i + 1] > 0.05) held++;
      if (len[i] > 2.5 * med) jump++;
      const [ax, ay] = steps[i - 1], [bx, by] = steps[i + 1], wx = ax + bx, wy = ay + by, w = Math.hypot(wx, wy);
      if (w > 0.1) { const across = Math.abs(steps[i][0] * wy - steps[i][1] * wx) / w; if (across > 1.5) side++; }
    }
    out.push({ id, frames: steps.length, med: +med.toFixed(2), held, jump, side, score: held + jump * 2 + side * 2, len });
  }
  out.sort((a, b) => b.score - a.score);
  const gaps = rec.gaps.slice().sort((a, b) => a - b);
  console.log(`frames: median ${gaps[gaps.length >> 1]} ms, 95th percentile ${gaps[Math.floor(gaps.length * 0.95)]} ms, over 25 ms ${gaps.filter(g => g > 25).length} of ${gaps.length}`);
  if (rec.shown) {
    // each label's frames shown; a change: shown -> not or back; a flicker: back within a second of going (or gone within
    // a second of coming)
    let changes = 0, flicker = 0;
    const last = new Map(), sinceChange = new Map();
    const tsOf = i => rec.gaps.slice(0, i).reduce((a, b) => a + b, 0);
    for (let i = 0; i < rec.shown.length; i++) {
      const now = new Set(rec.shown[i]), t = tsOf(i);
      const keys = new Set([...now, ...last.keys()]);
      for (const k of keys) {
        const was = last.get(k) ?? false, is = now.has(k);
        if (i > 0 && was !== is && !k.startsWith('g:')) { changes++; if (t - (sinceChange.get(k) ?? -1e9) < 1000) flicker++; sinceChange.set(k, t); }
        last.set(k, is);
      }
    }
    const secs = rec.ms / 1000, avg = rec.shown.reduce((n, x) => n + x.filter(k => !k.startsWith('g:')).length, 0) / rec.shown.length;
    let groupChanges = 0; for (let i = 1; i < rec.shown.length; i++) { const a = rec.shown[i - 1].filter(k => k.startsWith('g:')).map(k => k.split('@')[0]).sort().join(), b = rec.shown[i].filter(k => k.startsWith('g:')).map(k => k.split('@')[0]).sort().join(); if (a !== b) groupChanges++; }
    console.log(`labels: the groups ("N trains") different in ${groupChanges} of ${rec.shown.length} frames; trains' own labels: ${avg.toFixed(0)} shown a frame on average; ${(changes / secs).toFixed(1)} appear or go a second, ${(flicker / secs).toFixed(1)} of them within a second of their last change (flicker)`);
  }
  console.log(`${rec.n} painted frames in ${Math.round(rec.ms)} ms (frame gap median ${gaps[gaps.length >> 1]} ms, longest ${gaps.at(-1)} ms); the trains sent to the map ${rec.sends} times`);
  console.log(`${out.length} moving trains measured: held frames ${out.reduce((n, x) => n + x.held, 0)}, jumps ${out.reduce((n, x) => n + x.jump, 0)}, sideways snaps ${out.reduce((n, x) => n + x.side, 0)}`);
  for (const x of out.slice(0, 10)) console.log(`  ${x.id}: ${x.frames} steps, median ${x.med} px, held ${x.held}, jumps ${x.jump}, sideways ${x.side}`);
  // --steps: the worst train's steps, frame by frame (px), with the frames' gaps (ms)
  if (args.includes('--steps') && out[0]) console.log(`  ${out[0].id} steps: ${out[0].len.slice(0, 80).map((l, i) => `${l.toFixed(1)}/${rec.gaps[i]}`).join(' ')}`);
} finally { await browser.close(); }
