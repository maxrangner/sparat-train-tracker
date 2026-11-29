// Taps at the end of a move (Max's phone, 2026-11-29: "Clicks when animations are still playing is not registered.
// Annoying when trying to click right at the perceived end of an animation"): on a phone with a finger, a move is
// started, then at 75, 90, 100 and 110 % of its time something is tapped; each tap must do what it does at rest.
// The moves: ☰'s menu shutting (a start chip tapped), ☰'s menu coming out (its Settings row), the sheet's glide after a
// tap on its handle (a setting tapped), a chip's card closing by Esc (another chip), the search closing (a chip).
// Not checkable here: a real finger's timing and wobble, a busy phone (the taps here land within ~20 ms of the time).
// node tools/late-tap-check.mjs (with npm run dev; PAGE= for another port). Replay CARD_HOUR.
import { launch, sleep, CARD_HOUR, PHONE } from './lib/browser.mjs';
import { waitForMap, until, toRest, openChip, openSearch, openFromMenu, fingerTap } from './lib/screen.mjs';

// (from 75 %: Max's note is about the end of a move; at 50 % a chip gliding with the sheet moves ~30 px in the ~20 ms
// the scan's finger takes to land after it measured where the chip was, and misses it by the scan's own lag)
const SHARES = [0.75, 0.9, 1, 1.1];
const WHY = process.argv.includes('--why');   // (each lost tap's events: where it landed, whether a click came)
const fails = [], notes = [];
const ok = (c, w) => { (c ? notes : fails).push(w); };
const browser = await launch();
try {
  const p = await waitForMap(browser, { replay: CARD_HOUR, lang: 'en', theme: 'dark', size: PHONE });
  await sleep(2500);
  const ms = name => p.evaluate(n => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(`--t-${n}`)) * 1000, name);
  const fold = await ms('fold'), glide = await ms('glide');
  // one move, then one tap at share of its time: { setup, start, dur, target, done } -> whether the tap did its thing
  // (the menu as the move wants it, standing, for 600 ms: back on Home from Settings it comes out again by itself, and a
  // ☰ tap in that moment shut it instead; a scan's fault, 2026-11-29)
  const menuIs = open => until(p, o => { const n = document.getElementById('nav'); const now = o ? !n.hidden && !n.getAnimations().length && n.style.visibility !== 'hidden' : n.hidden;
    if (!now) window.__since = 0; else if (!window.__since) window.__since = performance.now(); return now && performance.now() - window.__since > 600; }, 4000, open);
  // (Home at rest with the menu shut: back from Settings the menu comes out again by itself, also after toRest's Esc)
  async function shutMenu() {
    await toRest(p);
    for (let i = 0; i < 4; i++) {
      await sleep(900);
      if (await p.evaluate(() => document.getElementById('nav').hidden)) return;
      await p.keyboard.press('Escape');
    }
  }
  async function attempt({ setup, start, dur, target, done, menu }, share) {
    await setup();
    await sleep(300);
    if (menu !== undefined && !await menuIs(menu)) return `menu not ${menu ? 'open' : 'shut'} at the start`;
    const before = await p.evaluate(() => document.documentElement.dataset.theme);
    await start();
    await sleep(Math.max(0, dur * share - 20));   // (the finger's own trip takes ~20 ms)
    const at = await p.evaluate((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r && r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; }, target);
    if (!at) return 'not there';
    if (WHY) await p.evaluate(() => { window.__why = []; for (const t of ['touchstart', 'touchend', 'pointerdown', 'pointerup', 'click']) if (!window.__whyOn) addEventListener(t, (e) => { const el = e.target; window.__why?.push(`${t}${e.defaultPrevented ? '!' : ''} ${el.id || el.className?.toString().slice(0, 30) || el.tagName}` + (t === 'pointerdown' ? ` [chips inert ${document.getElementById('chips').inert} vis ${getComputedStyle(document.getElementById('chips')).visibility} html '${document.documentElement.className}' nav hidden ${document.getElementById('nav').hidden} top ${window.__stack.top()} at ${e.clientX},${e.clientY}]` : '')); }, true); window.__whyOn = true; });
    await p.touchscreen.tap(at.x, at.y);
    const got = (await until(p, done, 1500, before)) ? 'ok' : 'lost';
    if (WHY && got === 'lost') console.log(`    why (${Math.round(share * 100)}%): ${(await p.evaluate(() => window.__why.join(' | ')))} -> on ${await p.evaluate(() => window.__stack.top())}`);
    return got;
  }
  const MOVES = [
    { name: "☰'s menu shutting, then the Statistik chip", menu: true, setup: async () => { await toRest(p); await fingerTap(p, '#nav-button'); }, start: () => fingerTap(p, '#nav-button'),
      dur: fold, target: '#chips [data-chip="stats"]', done: () => window.__stack.top() === 'stats' },
    { name: "☰'s menu coming out, then its Settings row", menu: false, setup: shutMenu, start: () => fingerTap(p, '#nav-button'),
      dur: fold, target: '#open-settings', done: () => window.__stack.top() === 'page:settings' },
    { name: "the sheet's glide after a tap on its handle, then a setting (Look)", setup: async () => { await toRest(p); await openFromMenu(p, 'settings'); await p.evaluate(() => window.__stack.setLevel(1)); await sleep(600); },
      start: () => fingerTap(p, '#sheet .sh-grab'), dur: glide,
      target: '#settings [data-key="theme"] button[aria-pressed="false"][data-v="light"], #settings [data-key="theme"] button[aria-pressed="false"][data-v="dark"]',
      done: was => document.documentElement.dataset.theme !== was },
    { name: "Statistik's card closing by Esc, then the Saved chip", setup: async () => { await toRest(p); await openChip(p, 'stats'); await sleep(400); }, start: () => p.keyboard.press('Escape'),
      dur: glide, target: '#chips [data-chip="saved"]', done: () => window.__stack.top() === 'saved' },
    { name: 'the search closing by Esc, then the Statistik chip', setup: async () => { await openSearch(p); }, start: () => p.keyboard.press('Escape'),
      dur: glide, target: '#chips [data-chip="stats"]', done: () => window.__stack.top() === 'stats' },
  ];
  for (const m of MOVES) {
    const got = [];
    for (const s of SHARES) got.push(`${Math.round(s * 100)}% ${await attempt(m, s)}`);
    ok(got.every(g => g.endsWith(' ok')), `${m.name} (${Math.round(m.dur)} ms): ${got.join(', ')}`);
  }
} finally { await browser.close(); }
for (const n of notes) console.log(`  ok   ${n}`);
for (const f of fails) console.log(`  FAIL ${f}`);
console.log(fails.length ? `late-tap-check: ${fails.length} failed` : 'late-tap-check ok: every tap at 75-110 % of a move did its thing');
process.exit(fails.length ? 1 : 0);
