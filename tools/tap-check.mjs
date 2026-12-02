// The tap rules (Max, 2026-11-23: "a lot of FIRST taps did nothing, second closed"; the rules are at the top of
// src/stack.js), on a phone (393 x 851, a finger) and a computer (1500 x 1000, a mouse), on the replay of 17 Nov 16:00
// (CARD_HOUR), with real taps on the map's empty ground, trains and stations:
//   R1  one tap on empty ground always does something visible: the sheet down at least STEP_PX (40 px) to the page's
//       lowest height, or every page closed (Home at rest); never a step back through earlier pages. A train's card
//       closes in that one tap at any height, on a phone too (Max, 2026-11-29). Max's cases:
//       (a) a train, "to …" picked in its chooser, a tap; (b) the chooser open, a tap (it shuts in that same tap);
//       (c) "Show only" on, a train, a tap; (d) a "2 trains" list, a train from it, taps: never the list again.
//       Also: ☰'s menu open over Home, one tap: the menu shut; the search open, one tap: shut.
//   R2  a tap on a train (☰'s menu open; the chooser open) or a station (a train's page open) opens it at once.
//   R3  "Show only" stays through map taps until its × is tapped; a company on the Filter page (☰) or in Statistik's
//       list sets it (both on Home until the start chips, 2026-11-25).
//   R4  Esc steps back one page (a train from a "2 trains" list: the list); the back chip goes Home.
// And Max's notes of 2026-11-23: 4 a computer's handle is a small ⌃/⌄ arrow (a tap moves the sheet), a phone keeps the
// dash (on a chip's card: Home has none since 2026-11-25); 5 no hint over the lateness colours (Filter's); 6 rows rounded (hover, focus, press follow
// the corners), their lines between them straight; 7 a train's messages opened at the bottom edge come into view at
// once (the page scrolls), and (live only) the disruptions' "Rail work" fold raises the sheet and lowers it again when
// shut; 8 a tap on the messages row's arrow opens them.
// Not checkable here: a real finger's wobble, a phone's own tap handling (the test browser's taps are exact).
// Run: PAGE=http://localhost:5182/ node tools/tap-check.mjs
import { launch, CARD_HOUR, sleep, PHONE } from './lib/browser.mjs';
import { waitForMap, until, toRest, setLevel, openSearch, openDisruptions, openChip, openFromMenu, fingerDrag } from './lib/screen.mjs';

const PC = { width: 1500, height: 1000, deviceScaleFactor: 1 };
const STEP_PX = 40;
let failed = 0;
const notes = [];
const ok = (good, what) => { console.log(`${good ? 'ok  ' : 'FAIL'} ${what}`); if (!good) failed++; };

const browser = await launch();
try {
  for (const [dev, size] of [['phone', PHONE], ['pc', PC]]) {
    const p = await waitForMap(browser, { size, replay: CARD_HOUR, lang: 'sv', view: '11/59.33/18.06' });
    await sleep(2000);
    const say = s => `${s.keys}@${s.level} shown ${s.shown}${s.picking ? ' chooser open' : ''}${s.nav ? ' ☰ open' : ''}${s.searching ? ' searching' : ''}`;
    const state = () => p.evaluate(() => ({ keys: window.__stack.keys().join('>'), top: window.__stack.top(), level: window.__stack.level,
      shown: Math.round(parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sheet-shown'))),
      picking: Boolean(document.querySelector('#panel .cd-pick')), nav: !document.getElementById('nav').hidden, searching: window.__stack.searching,
      filter: document.getElementById('line').dataset.id === 'filter' && !document.getElementById('line').hidden }));
    // a place on the map with nothing to tap within 40 px, clear of the sheet, the line and the map's buttons
    const emptySpot = () => p.evaluate(() => {
      const m = window.__map, wide = innerWidth >= 440, shown = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sheet-shown'));
      const yMax = wide ? innerHeight - 60 : innerHeight - shown - 70;
      for (let y = 110; y < yMax; y += 21) for (let x = wide ? 480 : 30; x < innerWidth - 90; x += 27) {
        const f = m.queryRenderedFeatures([[x - 40, y - 40], [x + 40, y + 40]]).filter(g => /train|station|disruption/.test(g.layer.id));
        if (f.length) continue;
        // (the page's station names (from zoom 11 since 2026-12-02) and train labels: page elements the map doesn't know)
        if ([...document.querySelectorAll('.station-name, .past-label, .near-label')].some((e) => { const r = e.getBoundingClientRect(); return r.right > x - 40 && r.left < x + 40 && r.bottom > y - 40 && r.top < y + 40; })) continue;
        const ok = [[0, 0], [-30, -30], [30, 30], [-30, 30], [30, -30]].every(([dx, dy]) => document.elementFromPoint(x + dx, y + dy)?.tagName === 'CANVAS');
        if (ok) return { x, y };
      }
      return null;
    });
    const tap = async (pt) => { if (dev === 'phone') await p.touchscreen.tap(pt.x, pt.y); else await p.mouse.click(pt.x, pt.y); await sleep(800); };
    const tapEmpty = async () => { const pt = await emptySpot(); if (!pt) throw new Error('no empty ground on the map to tap'); await tap(pt); };
    // what one map tap did: 'home' (every page closed, Home at rest), 'down' (same page, the sheet 40 px or more lower), else null
    const did = (a, b) => (b.keys === 'home' && b.level === 0 && (a.keys !== 'home' || a.shown - b.shown >= STEP_PX) ? 'home'
      : b.top === a.top && a.shown - b.shown >= STEP_PX ? 'down' : null);
    // taps until Home at rest (at most 3): the pages on top after each
    async function tapsHome() {
      const tops = [];
      for (let i = 0; i < 3; i++) { const s = await state(); if (s.keys === 'home' && s.level === 0) break; await tapEmpty(); tops.push((await state()).top); }
      return tops;
    }
    // a train on the map whose card has the "to …" chooser with another stop to pick (brand: of that company)
    async function openChooserTrain(brand = null) {
      const ids = await p.evaluate(b => window.__trains.reports().map(r => r.id).filter(id => !b || window.__lateness.brand(id) === b), brand);
      for (const id of ids.slice(0, 25)) {
        await p.evaluate(i => window.__stack.open(`train:${i}`), id);
        await until(p, () => Boolean(document.querySelector('#panel .panel-more, #panel .state')), 6000);
        await sleep(400);
        if (await p.evaluate(() => Boolean(document.querySelector('#panel button.cd-stop')))) { await sleep(900); return id; }
      }
      return null;
    }
    const openChooser = async () => { await p.evaluate(() => { if (!document.querySelector('#panel .cd-pick')) document.querySelector('#panel button.cd-stop')?.click(); }); await sleep(700); };

    // ---- R1 (a): a stop picked in the chooser, then one tap ----
    await toRest(p);
    const ta = await openChooserTrain();
    if (!ta) ok(false, `${dev} R1a: no train with a "to …" chooser found`);
    else {
      await openChooser();
      const picked = await p.evaluate(() => { const r = document.querySelector('#panel .cd-row:not(.on)'); r?.click(); return r?.querySelector('b')?.textContent ?? null; });
      await sleep(1200);
      const a0 = await state();
      await tapEmpty();
      const a1 = await state();
      // (a computer's card rests whole, its low is its half: nothing to lower, the tap closes it)
      // (a phone's too since 2026-11-29: a train's card closes at any height, its compact view only by a pull down)
      ok(did(a0, a1) === 'home', `${dev} R1a: "till ${picked}" picked, one map tap: ${say(a0)} -> ${say(a1)} (want it closed)`);
      const rest = await tapsHome();
      ok(rest.length <= 1 && (await state()).keys === 'home', `${dev} R1a: then Home at rest in ${rest.length} more tap(s) (${rest.join(', ') || '-'})`);
    }

    // ---- R1 (b): the chooser open, one tap: it shuts in the same tap, and the sheet moves or closes ----
    await toRest(p);
    if (await openChooserTrain()) {
      await openChooser();
      const b0 = await state();
      await tapEmpty();
      const b1 = await state();
      ok(b0.picking && !b1.picking && did(b0, b1) === 'home', `${dev} R1b: the chooser open, one map tap: ${say(b0)} -> ${say(b1)} (want the chooser shut and the card closed)`);
      await tapsHome();
    }

    // ---- R3 + R1 (c): "Show only" from the Filter page (☰; Home's filter card until 2026-11-25, the search's chips
    // until 2026-11-24), a train of that company, taps ----
    await openFromMenu(p, 'filter');
    await sleep(1000);
    const chips = await p.evaluate(() => [...document.querySelectorAll('#sheet .pg[data-key="filter"] .co-filter .co-f')].map(c => c.dataset.cofilter));
    ok(chips.length > 0, `${dev} R3: the Filter page lists the companies (${chips.length})`);
    const co = chips[0];
    await p.evaluate(() => document.querySelector('#sheet .pg[data-key="filter"] .co-filter .co-f')?.click());
    await sleep(900);
    const c0 = await state();
    ok(c0.filter && c0.top === 'filter', `${dev} R3: the company "${co}" sets its filter (line above the bar ${c0.filter ? 'shown' : 'not shown'}), Filter stays (${c0.top})`);
    await toRest(p);
    const tc = await openChooserTrain(co);
    if (!tc) notes.push(`${dev} R1c: no ${co} train with a chooser (not checked)`);
    else {
      const c1 = await state();
      await tapEmpty();
      const c2 = await state();
      ok(did(c1, c2) === 'home', `${dev} R1c: "Show only" ${co} on, its train open, one map tap: ${say(c1)} -> ${say(c2)}`);
      await tapsHome();
    }
    const c3 = await state();
    ok(c3.filter, `${dev} R3: "Show only" still on after the map taps (line ${c3.filter ? 'shown' : 'gone'})`);
    await p.evaluate(() => document.querySelector('#line .line-x')?.click());
    await sleep(400);
    ok(!(await state()).filter, `${dev} R3: its × clears it`);

    // ---- R3 from Statistik (Max, 2026-11-23: "when filtering an operator: clicking the map dismisses the filtering.
    // Also in a train card when filtering, if dismissing the train card the filtering goes away"): a company in
    // Statistik's list (the chip's card; Home's list until 2026-11-25) is the filter at once; map taps back to Home and a
    // train opened and closed keep it ----
    await toRest(p);
    await openChip(p, 'stats');
    await setLevel(p, 2);
    await sleep(700);
    const hco = await p.evaluate(() => { const b = document.querySelector('.pg[data-key="stats"] [data-filter="brand"]'); b?.click(); return b?.dataset.v ?? null; });
    await sleep(900);
    if (!hco) notes.push(`${dev} R3 Statistik: no company row on Statistik (not checked)`);
    else {
      const h0 = await state();
      await tapsHome();
      const h1 = await state();
      const ht = await openChooserTrain(hco);
      if (ht) await tapsHome();
      const h2 = await state();
      ok(h0.filter && h1.filter && h2.filter, `${dev} R3 Statistik: ${hco} from Statistik's list is the filter (${h0.filter}); after map taps home (${h1.filter}); after a train opened and closed (${ht ? h2.filter : 'no train'})`);
      await p.evaluate(() => document.querySelector('#line .line-x')?.click());
      await sleep(400);
    }

    // ---- R1 (d): a "2 trains" list, a train from it, taps: the card closes, never back to the list ----
    await toRest(p);
    const openPickTrain = async () => {
      await p.evaluate(() => { const ids = window.__trains.reports().map(r => r.id).slice(0, 2); window.__picker(ids.map((id, i) => ({ id, label: String(2200 + i), company: 'Test' }))); });
      await sleep(900);
      await p.evaluate(() => document.querySelector('#picker [data-i]')?.click());
      await until(p, () => window.__stack.top()?.startsWith('train:'), 4000);
      await sleep(1500);
    };
    await openPickTrain();
    const d0 = await state();
    const dTops = await tapsHome();
    const d1 = await state();
    ok(d0.keys.includes('pick:') && d0.top.startsWith('train:') && !dTops.some(k => k?.startsWith('pick:')) && d1.keys === 'home' && dTops.length === 1,
      `${dev} R1d: ${d0.keys}, map taps: ${dTops.join(' -> ')} (want Home in one tap, never the list again)`);

    // ---- R1 (e): a page at full (Settings), one tap on the map left beside or above it: closed (a phone: only the
    // strip at the top is map; it lowered the page to half until Max's question 2 of 2026-11-29) ----
    await toRest(p);
    await openFromMenu(p, 'settings');
    await setLevel(p, 2);
    await sleep(400);
    const f0 = await state();
    const strip = await p.evaluate(() => {
      const top = document.getElementById('sheet').getBoundingClientRect().top, wide = innerWidth >= 440;
      for (let y = wide ? 300 : 6; y < (wide ? innerHeight - 60 : top - 4); y += 6) for (let x = wide ? 600 : 100; x < innerWidth - 80; x += 20) {
        if (document.elementFromPoint(x, y)?.tagName === 'CANVAS' && !window.__map.queryRenderedFeatures([[x - 30, Math.max(0, y - 30)], [x + 30, y + 30]]).some(f => /train|station/.test(f.layer.id) || f.layer.type === 'symbol')) return { x, y };
      }
      return null;
    });
    if (!strip) notes.push(`${dev} R1e: no empty map beside the page at full (not checked)`);
    else {
      await tap(strip);
      const f1 = await state();
      ok(f0.level === 2 && f1.keys === 'home' && f1.level === 0, `${dev} R1e: Settings at full, one tap on the map (${strip.x}, ${strip.y}): ${say(f0)} -> ${say(f1)} (want Home at rest)`);
    }

    // ---- R4: Esc one page back (the list); no Home chip (2026-11-23): a pull down below low goes home ----
    await toRest(p);
    await openPickTrain();
    await p.keyboard.press('Escape');
    await sleep(600);
    const e1 = await state();
    ok(e1.top?.startsWith('pick:'), `${dev} R4: Esc over a train from a list: ${e1.keys} (want the list)`);
    await p.evaluate(() => document.querySelector('#picker [data-i]')?.click());
    await sleep(1200);
    ok(await p.evaluate(() => !document.querySelector('#sheet .sh-back')), `${dev} R4: a Home chip is there (want none)`);

    // ---- R1 with ☰'s menu open, and with the search open (a computer: the map is free beside the sheet) ----
    // (over Home at rest: Home has no other height since the start chips, 2026-11-25; ☰ over a chip's card closes the
    // card first, tools/pc-check.mjs)
    await toRest(p);
    await p.click('#nav-button');
    await sleep(400);
    const n0 = await state();
    await tapEmpty();
    const n1 = await state();
    ok(n0.nav && !n1.nav && n1.level === 0, `${dev} R1: ☰ open over Home, one map tap: ${say(n0)} -> ${say(n1)} (want the menu shut and Home at rest)`);
    if (dev === 'pc') {
      await openSearch(p);
      const s0 = await state();
      await tapEmpty();
      const s1 = await state();
      ok(s0.searching && !s1.searching && s1.level === 0, `${dev} R1: the search open, one map tap: ${say(s0)} -> ${say(s1)}`);
    }

    // ---- R2: a train tapped with ☰ open; a station and a train tapped with a card's chooser open ----
    const resetView = async () => { await p.evaluate(() => window.__map.jumpTo({ center: [18.06, 59.33], zoom: 11 })); await sleep(1200); };
    // a train dot with no other train near, clear of the sheet (not: exclude); its tap opens it, or its "N trains" list
    const loneTrain = exclude => p.evaluate((ex) => {
      const m = window.__map, wide = innerWidth >= 440, shown = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sheet-shown'));
      for (const f of m.queryRenderedFeatures({ layers: ['train-dots'] })) {
        if (f.properties.id === ex) continue;
        const q = m.project(f.geometry.coordinates);
        if (q.y < 90 || q.x < (wide ? 480 : 20) || q.x > innerWidth - 90 || q.y > (wide ? innerHeight - 40 : innerHeight - shown - 50)) continue;
        if (m.queryRenderedFeatures([[q.x - 30, q.y - 30], [q.x + 30, q.y + 30]], { layers: ['train-dots'] }).length !== 1) continue;
        if (m.queryRenderedFeatures([[q.x - 20, q.y - 20], [q.x + 20, q.y + 20]], { layers: ['station-dots', 'station-names'] }).length) continue;
        if (document.elementFromPoint(q.x, q.y)?.tagName !== 'CANVAS') continue;
        return { id: f.properties.id, x: q.x, y: q.y };
      }
      return null;
    }, exclude ?? null);
    await toRest(p);
    await resetView();
    await p.click('#nav-button');
    await sleep(400);
    const lt = await loneTrain();
    if (!lt) notes.push(`${dev} R2: no lone train to tap with ☰ open (not checked)`);
    else {
      await tap(lt);
      const r1 = await state();
      ok(/^(train|pick):/.test(r1.top ?? ''), `${dev} R2: ☰ open, one tap on a train: ${say(r1)} (want its page at once)`);
    }
    await toRest(p);
    await resetView();
    const tr2 = await openChooserTrain();
    if (tr2) {
      await openChooser();
      await sleep(600);
      // a station (zoom 11: drawn), clear of trains and the sheet
      const st = await p.evaluate(() => {
        const m = window.__map, wide = innerWidth >= 440, shown = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sheet-shown'));
        for (const f of m.queryRenderedFeatures({ layers: ['station-dots'] })) {
          const q = m.project(f.geometry.coordinates);
          if (q.y < 90 || q.x < (wide ? 480 : 20) || q.x > innerWidth - 90 || q.y > (wide ? innerHeight - 40 : innerHeight - shown - 50)) continue;
          if (m.queryRenderedFeatures([[q.x - 18, q.y - 18], [q.x + 18, q.y + 18]], { layers: ['train-dots'] }).length) continue;
          if (m.queryRenderedFeatures([[q.x - 5, q.y - 5], [q.x + 5, q.y + 5]], { layers: ['train-labels'] }).length) continue;
          if (document.elementFromPoint(q.x, q.y)?.tagName !== 'CANVAS') continue;
          return { sig: f.properties.sig, x: q.x, y: q.y };
        }
        return null;
      });
      if (!st) notes.push(`${dev} R2: no station clear of trains to tap (not checked; ${await p.evaluate(() => window.__map.queryRenderedFeatures({ layers: ['station-dots'] }).length)} station dots drawn)`);
      else {
        const before = await state();
        await tap(st);
        const r2 = await state();
        ok(r2.top === `station:${st.sig}`, `${dev} R2: ${say(before)}, one tap on station ${st.sig}: ${say(r2)} (want its board at once)`);
      }
      await toRest(p);
      await openChooserTrain();
      await openChooser();
      const other = await loneTrain(await p.evaluate(() => window.__stack.top().slice(6)));
      if (other) {
        // (where it is now: the camera follows the open train, so the map moves under it; on a busy PC the time between
        // finding it and the tap let the tap land on another train, 2450 for 280, the round check of 2026-11-29 night)
        const now = await p.evaluate((id) => {
          const f = window.__map.queryRenderedFeatures({ layers: ['train-dots'] }).find(g => g.properties.id === id);
          return f && window.__map.project(f.geometry.coordinates);
        }, other.id);
        await tap(now ? { x: now.x, y: now.y } : other);
        const r3 = await state();
        ok(r3.top === `train:${other.id}` || Boolean(r3.top?.startsWith('pick:')), `${dev} R2: the chooser open, one tap on another train: ${say(r3)} (want its page at once)`);
      } else notes.push(`${dev} R2: no other lone train to tap (not checked)`);
    }

    // ---- 4: the handle on a computer is an arrow; a phone keeps the dash (on a chip's card, Statistik at half: Home
    // has no handle since the start chips, 2026-11-25) ----
    await toRest(p);
    await openChip(p, 'stats');
    await sleep(500);   // (the arrow's turn ended)
    const grab = () => p.evaluate(() => {
      const g = document.querySelector('#sheet .sh-grab'), i = g.querySelector('i'), a = g.querySelector('.sh-arrow');
      const r = (a && a.offsetParent ? a : g).getBoundingClientRect();
      return { dash: Boolean(i?.offsetParent), arrow: Boolean(a?.offsetParent), turn: a ? getComputedStyle(a).transform : 'none', x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    const g0 = await grab(), l0 = (await state()).level;
    if (dev === 'pc') {
      // (it points the way its next click goes, 2026-11-24: down while more of the page is hidden, up when all is shown)
      const turned = g => !(g.turn === 'none' || /matrix\(1, 0, 0, 1/.test(g.turn));
      const more0 = await p.evaluate(() => document.getElementById('sheet').dataset.next === 'more');
      ok(!g0.dash && g0.arrow && turned(g0) === more0, `pc 4: Statistik at half, the handle is an arrow pointing ${turned(g0) ? 'down' : 'up'} (dash ${g0.dash}, arrow ${g0.arrow}, ${g0.turn}; ${more0 ? 'more hidden' : 'all shown'})`);
      await p.mouse.click(g0.x, g0.y);
      await sleep(700);
      const g1 = await grab(), l1 = (await state()).level;
      const more = await p.evaluate(() => document.getElementById('sheet').dataset.next === 'more');
      ok(l1 !== l0 && turned(g1) === more, `pc 4: a click on the arrow moves the sheet's edge (level ${l0} -> ${l1}) and it points ${turned(g1) ? 'down' : 'up'} (${more ? 'more hidden' : 'all shown'})`);
    } else ok(g0.dash && !g0.arrow, `phone 4: Statistik's handle is the dash (dash ${g0.dash}, arrow ${g0.arrow})`);

    // ---- 5: no hint line over the lateness bar at any height (Max, 2026-11-24: 'Remove the "just nu tryck..." line';
    // on the Filter page since the start chips, 2026-11-25, on Home until then) ----
    await openFromMenu(p, 'filter');
    const hint = [];
    for (const l of [0, 1, 2]) { await setLevel(p, l); await sleep(300); hint.push(await p.evaluate(() => Boolean(document.querySelector('#sheet .pg[data-key="filter"] .lg-hint')))); }
    ok(!hint.some(Boolean), `${dev} 5: Filter's hint line at low/half/full: ${hint.join('/')} (want none)`);

    // ---- 6: rows rounded, the lines between them straight (Statistik's rows, its Most late: Home's until 2026-11-25) ----
    await toRest(p);
    await openChip(p, 'stats');
    await setLevel(p, 2);
    const shape = await p.evaluate(() => {
      const rows = [...document.querySelectorAll('#sheet .pg[data-key="stats"] .rows > .row')].filter(r => r.offsetParent);
      const two = rows.find(r => r.previousElementSibling?.classList.contains('row'));
      return { n: rows.length, radius: rows.map(r => parseFloat(getComputedStyle(r).borderTopLeftRadius)), border: rows.map(r => getComputedStyle(r).borderTopColor),
        line: two ? getComputedStyle(two, '::before').borderTopWidth : null };
    });
    ok(shape.n > 0 && shape.radius.every(r => r >= 8), `${dev} 6: Statistik's rows rounded (${shape.n} rows, radii ${[...new Set(shape.radius)].join(', ')} px)`);
    ok(shape.line === null || shape.line === '1px', `${dev} 6: the line between two rows still drawn (${shape.line ?? 'no two rows'})`);
    await p.evaluate(() => { const ids = window.__trains.reports().map(r => r.id).slice(0, 2); window.__picker(ids.map((id, i) => ({ id, label: String(2200 + i), company: 'Test' }))); });
    await sleep(800);
    const pr = await p.evaluate(() => [...document.querySelectorAll('#picker .pick-list button')].map(b => parseFloat(getComputedStyle(b).borderTopLeftRadius)));
    ok(pr.length > 0 && pr.every(r => r >= 8), `${dev} 6: the "2 trains" list's rows rounded (${pr.join(', ')} px)`);

    // ---- 7, 8: a train's messages, opened by a tap on the row's arrow at the bottom edge of the page at full ----
    await toRest(p);
    let nt = null;
    for (const id of (await p.evaluate(() => window.__trains.reports().map(r => r.id))).slice(0, 60)) {
      await p.evaluate(i => window.__stack.open(`train:${i}`), id);
      await until(p, () => Boolean(document.querySelector('#panel .panel-more, #panel .state')), 6000);
      await sleep(250);
      if (await p.evaluate(() => Boolean(document.querySelector('#panel .tv-box')))) { nt = id; break; }
    }
    if (!nt) notes.push(`${dev} 7/8: no train with messages (not checked)`);
    else {
      // (a short screen: the messages' row near the bottom edge of the page at full)
      await p.setViewport({ ...size, height: dev === 'pc' ? 470 : 560 });
      await sleep(800);
      await setLevel(p, 2);
      await sleep(600);
      // (folded first: open or folded is remembered on the device)
      if (await p.evaluate(() => document.querySelector('#panel .tv-box')?.classList.contains('open'))) { await p.evaluate(() => document.querySelector('#panel .tv-fold').click()); await sleep(500); }
      // the messages' row at the bottom of what is shown (once the card has drawn it: on a busy PC its notes came late and
      // the row wasn't there yet, the round's check of 2026-11-30)
      await until(p, () => Boolean(document.querySelector('#panel .tv-toggle')), 8000);
      const row = await p.evaluate(() => {
        const pg = document.querySelector('#panel').closest('.pg'), b = document.querySelector('#panel .tv-toggle');
        const view = pg.getBoundingClientRect(), shownBottom = Math.min(view.bottom, innerHeight);
        pg.scrollTop += b.getBoundingClientRect().bottom - (shownBottom - 44);
        const r = b.getBoundingClientRect(), a = [...b.querySelectorAll('.icon')].at(-1).getBoundingClientRect();
        return { open: b.getAttribute('aria-expanded'), x: a.x + a.width / 2, y: a.y + a.height / 2, bottom: r.bottom, scroll: pg.scrollTop };
      });
      await sleep(300);
      await tap(row);
      await sleep(600);
      const after = await p.evaluate(() => {
        const pg = document.querySelector('#panel').closest('.pg'), box = document.querySelector('#panel .tv-box');
        const view = pg.getBoundingClientRect(), r = box?.getBoundingClientRect();
        return { open: box?.classList.contains('open'), start: r ? Math.round(r.top) : null, end: r ? Math.round(r.bottom) : null, top: Math.round(view.top), view: Math.round(Math.min(view.bottom, innerHeight)) };
      });
      ok(row.open === 'false' && after.open, `${dev} 8: a tap on the messages row's arrow opens them (${row.open} -> ${after.open})`);
      // all of them in view, or (more than the page shows) scrolled up to their start
      ok(after.open && after.end !== null && (after.end <= after.view - 10 || after.start <= after.top + 40), `${dev} 7: the opened messages come into view at once (${after.start}-${after.end}, the page shows ${after.top}-${after.view})`);
      await p.evaluate(() => { const b = document.querySelector('#panel .tv-fold'); b?.click(); });
      await sleep(400);
      await p.setViewport(size);
      await sleep(800);
    }
    // ---- R1 (f): a train's card at half, a finger drags the map: a phone's card to its smallest, still open; a
    // computer's as it was (Max's phone, 2026-11-29: "When train card is open and you interact with the map (not
    // dismissing the card) it should compact to its smallest") ----
    await toRest(p);
    const tf = await openChooserTrain();
    if (!tf) notes.push(`${dev} R1f: no train to open (not checked)`);
    else {
      await setLevel(p, 1);
      const g0 = await state(), pt = await emptySpot();
      if (!pt) notes.push(`${dev} R1f: no empty map to drag (not checked)`);
      else {
        const cam = await p.evaluate(() => ({ center: window.__map.getCenter(), zoom: window.__map.getZoom() })), e0 = p.errors.length;
        await fingerDrag(p, pt, { x: pt.x - 90, y: pt.y + 30 });
        await sleep(800);
        // (the test browser's made-up finger: every drag on the map says this, on Home too (scratchpad drag-probe,
        // 2026-11-29); only this drag's are dropped)
        p.errors.splice(e0, Infinity, ...p.errors.slice(e0).filter(m => !/Ignored attempt to cancel a touchmove/.test(m)));
        const g1 = await state(), want = dev === 'phone' ? 0 : 1;
        ok(g0.level === 1 && g1.top === g0.top && g1.level === want, `${dev} R1f: a train's card at half, the map dragged: ${say(g0)} -> ${say(g1)} (want the card open at level ${want})`);
        // (the view back where it was: the cases after it tap trains found there)
        await toRest(p);
        await p.evaluate(c => window.__map.jumpTo(c), cam);
        await sleep(600);
      }
    }
    // ---- R1 (g): a double tap on the map (a zoom) leaves a train's card open; a phone's two-finger pinch never closes it
    // (Max, 2026-11-30: "Yes" to the double tap; a pinch "sometimes totally dismissed the card, that should also not
    // happen"; it may make a phone's card small) ----
    await toRest(p);
    const tg = await openChooserTrain();
    const pg = tg && await emptySpot();
    if (!pg) notes.push(`${dev} R1g: no train or no empty map (not checked)`);
    else {
      await setLevel(p, 1);
      const cam = await p.evaluate(() => ({ center: window.__map.getCenter(), zoom: window.__map.getZoom() })), e0 = p.errors.length;
      // (a double tap no longer guarded: the wait for a second tap made every tap's close 0.2-0.35 s late; Max's phone,
      // 2026-12-01: "There IS a new problem with this, not something to just accept"; the tap's close timed below)
      if (dev === 'phone') {
        const cdp = await p.createCDPSession(), t = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y, id]) => ({ x, y, id })) });
        // (one finger lands, then the other, they spread, one lifts and the other stays a while: a hand's pinch)
        // (and it zooms around the fingers, which move the map with them, a followed train too; Max, 2026-11-30: "it
        // zoomed relative to where you put your fingers. Also you could pan while in this mode"; it zoomed around the
        // train before: the map's point under the fingers ended 816 px away)
        const under = await p.evaluate(q => window.__map.unproject([q.x, q.y]), pg);
        await t('touchStart', [[pg.x - 15, pg.y, 1]]); await sleep(80);
        await t('touchStart', [[pg.x - 15, pg.y, 1], [pg.x + 15, pg.y, 2]]);
        for (let i = 1; i <= 8; i++) { await t('touchMove', [[pg.x - 15 - 8 * i + 3 * i, pg.y + 2 * i, 1], [pg.x + 15 + 8 * i + 3 * i, pg.y + 2 * i, 2]]); await sleep(16); }
        // (read once the map has drawn the last move: on a busy PC, read at once, it was a frame behind, 4 px; the check
        // of 2026-11-30 before main)
        const at = await p.evaluate(ll => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => r(window.__map.project(ll)), 60)))), under), off = Math.round(Math.hypot(at.x - pg.x - 24, at.y - pg.y - 16));
        await t('touchEnd', [[pg.x + 103, pg.y + 16, 2]]); await sleep(300); await t('touchEnd', []);
        await sleep(900);
        const d2 = await state();
        ok(d2.top.startsWith('train:'), `${dev} R1g: a two-finger pinch: ${say(d2)} (want the card open, small allowed)`);
        ok(off <= 3, `${dev} R1g: the pinch zooms around the fingers and moves with them: the map's point under them is ${off} px from them (want at most 3)`);
        await p.evaluate(c => window.__map.jumpTo(c), cam);
        await sleep(600);
      }
      // ---- R1h: a tap on empty map closes the card at once (the moment the sheet turns to Home, from the finger's
      // touch: no wait for a second tap; 0.22 s with the 200 ms wait, 0.03 s in v0.9.0) ----
      if ((await state()).top.startsWith('train:')) {
        const q = await emptySpot();
        await p.evaluate(() => {
          const sheet = document.getElementById('sheet');
          window.__tapT = { t0: null, home: null };
          const mark = () => { window.__tapT.t0 ??= performance.now(); };
          addEventListener('pointerdown', mark, { capture: true, once: true });
          addEventListener('touchstart', mark, { capture: true, once: true });
          const mo = new MutationObserver(() => { if (sheet.dataset.page === 'home') { window.__tapT.home = performance.now(); mo.disconnect(); } });
          mo.observe(sheet, { attributes: true, attributeFilter: ['data-page'] });
        });
        if (dev === 'phone') await p.touchscreen.tap(q.x, q.y); else await p.mouse.click(q.x, q.y);
        await sleep(900);
        const tt = await p.evaluate(() => window.__tapT), ms = tt.home && tt.t0 ? Math.round(tt.home - tt.t0) : null;
        ok(ms != null && ms <= 120, `${dev} R1h: a tap on empty map closes the card ${ms == null ? 'not at all' : `${ms} ms after the touch`} (want at most 120: no wait for a second tap)`);
      } else notes.push(`${dev} R1h: the card wasn't open after the pinch (not checked)`);
      p.errors.splice(e0, Infinity, ...p.errors.slice(e0).filter(m => !/Ignored attempt to cancel a touchmove/.test(m)));
      await toRest(p);
      await p.evaluate(c => window.__map.jumpTo(c), cam);
      await sleep(600);
    }

    await toRest(p);
    if (p.errors.length) ok(false, `${dev} page errors: ${p.errors.slice(0, 3).join(' | ')}`);
    await p.close();
  }

  // ---- 7 (live only): the disruptions' "Rail work" fold at half: the sheet rises to show it, and goes back when shut ----
  const live = await waitForMap(browser, { size: PHONE, lang: 'sv', wait: 20000 });
  await live.evaluate(() => { try { localStorage.setItem('railWorksOpen', 'false'); } catch { /* */ } });
  if (!(await openDisruptions(live, { wait: 30000 }))) notes.push('7: no disruptions live (the Rail work fold not checked)');
  else {
    const L = '#sheet .pg[data-key="dislist"]';
    await live.evaluate(L => { const f = document.querySelector(`${L} .dis-fold`); if (f?.getAttribute('aria-expanded') === 'true') f.click(); }, L);
    await setLevel(live, 1);
    await sleep(500);
    const has = await live.evaluate(L => Boolean(document.querySelector(`${L} .dis-fold`)), L);
    if (!has) notes.push('7: no rail work live (the fold not checked)');
    else {
      const l0 = await live.evaluate(() => window.__stack.level);
      await live.evaluate(L => document.querySelector(`${L} .dis-fold`).click(), L);
      await sleep(900);
      const shownOpen = await live.evaluate((L) => {
        const rows = [...document.querySelectorAll(`${L} .dis-works .dis-row`)];
        const sheetTop = document.getElementById('sheet').getBoundingClientRect().top;
        return { level: window.__stack.level, firstEnd: rows[0] ? Math.round(rows[0].getBoundingClientRect().bottom) : null, screen: innerHeight, sheetTop: Math.round(sheetTop) };
      }, L);
      ok(shownOpen.firstEnd !== null && shownOpen.firstEnd <= shownOpen.screen - 30, `phone 7: "Banarbeten" opened at half: its first row ends at ${shownOpen.firstEnd} of ${shownOpen.screen} (level ${l0} -> ${shownOpen.level})`);
      await live.evaluate(L => document.querySelector(`${L} .dis-fold`).click(), L);
      await sleep(900);
      const l2 = await live.evaluate(() => window.__stack.level);
      ok(l2 === l0, `phone 7: shut again, the sheet back to level ${l0} (now ${l2})`);
    }
  }
  await live.close();
} finally { await browser.close(); }
for (const n of notes) console.log(`note ${n}`);
console.log(failed ? `tap-check FAILED: ${failed}` : 'tap-check ok');
process.exit(failed ? 1 : 0);
