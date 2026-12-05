// The sheet on a phone (Max's phone test of 0.2.0, 2026-11-17; the one sheet since 2026-11-22, src/stack.js), in the
// test browser at phone size with the touch screen as the finger (a mouse drag of the sheet was cancelled by the
// browser once in four tries on 2026-11-23, pointercancel: not what a finger does):
//   1 the empty search with the keyboard up (the viewport shortened): the field stays above the keyboard and the hint
//     shows whole; the results scroll;
//   2 the sheet dragged: up and back below its start, held still, comes back to the height it started at (the nearest
//     height); pulled up and held: full; a pull down held: half; a short quick swipe down from full: half (a swipe goes
//     on to the next height); a long pull down below its lowest height closes every page (back to Home);
//   3 every height change glides (heights in between, sampled each frame): All stops, Fewer stops, the handle tap (from full: half)
//     (low ↔ half, from full to half), a short drag down from full;
//   4 the head (2026-11-23): the handle's target 44 px tall (the grip over the map and the handle), a finger's tap that
//     wanders 11 px still toggles, a tap on the head between its buttons toggles, a pull down of 110 px from the head
//     at full lowers it, Home's field pulled up raises the sheet (no search); a group's list ("2 trains here", and a
//     big one) opens at half showing all its rows, or as tall as half the screen.
// node tools/sheet-check.mjs (with npm run dev; PAGE= for another port). Not the phone: the feel and the real keyboard.
import { mkdirSync } from 'node:fs';
import { launch, sleep, PHONE, CARD_HOUR } from './lib/browser.mjs';
import { waitForMap, until, openSearch, toRest, openTrainByNumber, setLevel, sheetState, openChip } from './lib/screen.mjs';
mkdirSync('shots/test-0117', { recursive: true });   // (pictures aren't in git: a fresh working folder has no such folder)

const KEYBOARD_PX = 430;   // the phone keyboard's height in CSS pixels (Max's screenshot, 2026-11-17: 1120 of 2340 device pixels, 2.625 each)
const browser = await launch();
const fails = [], notes = [];
try {
  const page = await waitForMap(browser, { replay: CARD_HOUR, lang: 'sv', view: '11/59.33/18.06' });

  // ---- 0. The map credit at the start (its 5 s, before any touch): every link can be tapped, none under the grip
  // (2026-11-23: the grab strip covered it) ----
  const credit = await page.evaluate(() => {
    const c = document.getElementById('credit');
    if (!c || c.classList.contains('gone')) return null;
    return [...c.querySelectorAll('a')].map((a) => {
      const r = a.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return a.contains(hit) ? '' : `${a.textContent} under ${hit?.id || hit?.className}`;
    }).filter(Boolean);
  });
  if (credit === null) notes.push('0 the map credit had gone before it was looked at (a slow start): not checked');
  else if (credit.length) fails.push(`0 the map credit's links covered: ${credit.join(', ')}`);
  else notes.push('0 the map credit: every link can be tapped');

  // ---- 1. The empty search with the keyboard up ----
  await page.evaluate(() => { try { localStorage.removeItem('favourites'); } catch { /* none */ } });
  await openSearch(page);
  // the keyboard's height, and 90 px more (Max's screenshot)
  for (const extra of [0, 90]) {
    await page.setViewport({ ...PHONE, height: PHONE.height - KEYBOARD_PX - extra });
    await sleep(600);
    const s1 = await page.evaluate(() => {
      const res = document.getElementById('search-results'), field = document.getElementById('search').getBoundingClientRect();
      const hint = res.querySelector('p.empty, .lab'), r = hint?.getBoundingClientRect();
      return { field: [Math.round(field.top), Math.round(field.bottom)], hint: hint?.textContent?.slice(0, 30) ?? null, hintIn: Boolean(r && r.top >= 0 && r.bottom <= innerHeight),
        scrolls: res.scrollHeight > res.clientHeight + 2, canScroll: /auto|scroll/.test(getComputedStyle(res).overflowY), h: innerHeight };
    });
    if (s1.field[0] < 0 || s1.field[1] > s1.h) fails.push(`1 search, ${s1.h} px left: the field at ${s1.field.join('-')} is not above the keyboard`);
    if (!s1.hintIn) fails.push(`1 search, ${s1.h} px left: the hint "${s1.hint}" is not shown whole`);
    if (s1.scrolls && !s1.canScroll) fails.push(`1 search, ${s1.h} px left: the results don't fit and don't scroll`);
    notes.push(`1 search, keyboard up, ${s1.h} px left: the field at ${s1.field.join('-')}, hint "${s1.hint}…", the results scroll: ${s1.scrolls}`);
    await page.screenshot({ path: `shots/test-0117/search-keyboard-${s1.h}.jpg`, quality: 85 });
  }
  await page.setViewport(PHONE);
  await sleep(400);
  // 1b. The search at full pulled down a little on its empty part: the bar alone at rest, no empty half (Max, 2026-11-26:
  //     "when search is fully expanded and swipes down a little bit, there is just a huge area of empty space")
  {
    await page.evaluate(() => document.activeElement?.blur());
    const ts = page.touchscreen;
    await ts.touchStart(200, 400);
    for (let i = 1; i <= 8; i++) { await ts.touchMove(200, 400 + i * 12); await sleep(30); }
    await sleep(150); await ts.touchEnd(); await sleep(1200);
    const s = await page.evaluate(() => ({ level: window.__stack.level, searching: window.__stack.searching, h: Math.round(innerHeight - document.getElementById('sheet').getBoundingClientRect().top), low: window.__stack.heights[0] }));
    if (s.searching || s.level !== 0 || Math.abs(s.h - s.low) > 3) fails.push(`1b the search pulled down 96 px from full: level ${s.level}, ${s.h} px shown (rest ${s.low}), search ${s.searching ? 'still open' : 'shut'}`);
    else notes.push(`1b the search pulled down from full: shut, the bar alone at rest (${s.h} px)`);
  }
  await toRest(page);

  // ---- a train's page (through the search), one whose card has its stops (All stops); up to 8 tries ----
  async function openCard() {
    const numbers = await page.evaluate(() => [...new Set(window.__map.queryRenderedFeatures({ layers: ['train-dots'] })
      .map(f => String(window.__trains.get(f.properties.id)?.number ?? '')).filter(Boolean))].slice(0, 8));
    for (const number of numbers) {
      const key = await openTrainByNumber(page, number);
      if (key && await page.evaluate(() => Boolean(document.querySelector('#panel .panel-more')))) { await settle(); return key; }
    }
    return null;
  }
  // the sheet's shown height (a phone: it is slid down, its bottom at the screen's)
  const sheet = () => page.evaluate(() => { const r = document.getElementById('sheet').getBoundingClientRect();
    return { h: Math.round(innerHeight - r.top), top: Math.round(r.top), level: window.__stack.level, key: window.__stack.top(), keys: window.__stack.keys().length,
      full: document.getElementById('panel').classList.contains('full') }; });
  // the height each frame for ms (during a glide)
  const sample = ms => page.evaluate(ms => new Promise((done) => { const out = [], t0 = performance.now();
    const step = () => { out.push(Math.round(innerHeight - document.getElementById('sheet').getBoundingClientRect().top));
      if (performance.now() - t0 < ms) requestAnimationFrame(step); else done(out); }; requestAnimationFrame(step); }), ms);
  const between = (hs, a, b) => hs.filter(h => h > Math.min(a, b) + 3 && h < Math.max(a, b) - 3).length;
  // From the sheet's handle, through dy points, then let go: held still first (hold ms), or a quick swipe (fast). A
  // quick swipe is played inside the page, a finger's move each 16 ms: the test browser's own touches came 60-90 ms
  // apart on a loaded PC (2026-11-23), too slow to be a swipe.
  async function drag(points, { hold = 0, fast = false } = {}) {
    if (fast) {
      await page.evaluate(pts => new Promise((done) => {
        const s = document.getElementById('sheet'), r = s.getBoundingClientRect(), x = r.left + r.width / 2, y0 = r.top + 10, id = 7000 + Math.floor(Math.random() * 1000);
        const ev = (type, y) => new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, button: 0 });
        s.querySelector('.sh-grab').dispatchEvent(ev('pointerdown', y0));
        const ys = [];
        let last = 0;
        for (const dy of pts) { for (let k = 1; k <= 3; k++) ys.push(y0 + last + (dy - last) * k / 3); last = dy; }
        const step = () => { const y = ys.shift(); if (y === undefined) { document.dispatchEvent(ev('pointerup', y0 + last)); done(); return; } document.dispatchEvent(ev('pointermove', y)); setTimeout(step, 16); };
        setTimeout(step, 16);
      }), points);
      await sleep(600);
      return;
    }
    const c = await sheet();
    const x = PHONE.width / 2, y0 = c.top + 10, ts = page.touchscreen;
    await ts.touchStart(x, y0);
    let last = 0;
    for (const dy of points) {   // in steps of a finger's frames (16 ms)
      for (let k = 1; k <= 6; k++) { await ts.touchMove(x, y0 + last + (dy - last) * k / 6); await sleep(16); }
      last = dy;
    }
    if (hold) await sleep(hold);
    await ts.touchEnd();
    await sleep(600);
  }
  // until the sheet's height stops changing (a glide ends)
  // (two quiet readings in a row: a page busy drawing a card held a glide 140 ms before it began, 2026-11-23)
  const settle = async () => { let a = await sheet(), same = 0; for (let i = 0; i < 30; i++) { await sleep(120); const b = await sheet(); same = b.h === a.h ? same + 1 : 0; if (same >= 2) return b; a = b; } return a; };

  const key = await openCard();
  if (!key) fails.push('setup: no train page with its stops opened');
  else {
    // ---- 2. Dragged ----
    const half = await sheet();
    if (half.level !== 1) fails.push(`2 setup: the train's page opened at height ${half.level}, not half`);
    await drag([-60, -150, -100, 0, 60], { hold: 200 });
    const s2 = await sheet();
    if (s2.key !== key || s2.level !== 1 || Math.abs(s2.h - half.h) > 4) fails.push(`2 up then 60 px below the start: ${s2.key} at height ${s2.level}, ${s2.h} px (it started at ${half.h})`);
    notes.push(`2 up then 60 px below the start: back at ${s2.h} px (started ${half.h})`);
    await drag([-80, -200, -260], { hold: 200 });
    const up = await sheet();
    if (up.level !== 2 || !up.full) fails.push(`2 a pull up of 260 px, held: height ${up.level}, the card full ${up.full}`);
    await drag([40, 120, 250], { hold: 200 });
    const down = await sheet();
    if (down.level !== 1 || down.full) fails.push(`2 a pull down of 250 px from full, held: height ${down.level}, the card full ${down.full}`);
    await setLevel(page, 2);
    await settle();
    await drag([80, 160], { fast: true });
    const swiped = await sheet();
    if (swiped.level !== 1) fails.push(`2 a quick swipe of 160 px down from full: height ${swiped.level}`);
    await drag([-60, -130], { fast: true });
    const swipedUp = await sheet();
    if (swipedUp.level !== 2) fails.push(`2 a quick swipe of 130 px up from half: height ${swipedUp.level}`);
    // a long pull down below the lowest height: every page closes
    await page.evaluate(() => window.__stack.open('page:settings'));   // (two pages over Home)
    await sleep(500);
    await setLevel(page, 0);
    await settle();
    const before = await sheetState(page);
    await drag([40, 80, 110], { hold: 200 });
    const gone = await sheet();
    if (gone.key !== 'home' || gone.keys !== 1 || gone.level !== 0) fails.push(`2 a long pull down from ${before.keys.join(' > ')}: ${gone.key} (${gone.keys} pages) at height ${gone.level} (want Home alone, at rest)`);
    else notes.push(`2 a long pull down: ${before.keys.join(' > ')} → Home at rest`);

    // ---- 3. Glides: All stops, Fewer stops, the handle tap, a short drag down from full ----
    if (!(await openCard())) fails.push('setup: no train page reopened');
    else {
      const glide = async (name, act, want) => {
        const a = await sheet();
        const [hs] = await Promise.all([sample(900), act()]);
        await sleep(200);
        const b = await sheet();
        const mid = between(hs, a.h, b.h);
        if (b.level !== want) fails.push(`3 ${name}: height ${b.level}, wanted ${want}`);
        if (mid < 3) fails.push(`3 ${name}: jumped ${a.h} → ${b.h} px (${mid} frames in between)`);
        notes.push(`3 ${name}: ${a.h} → ${b.h} px, ${mid} frames in between`);
      };
      const tapHandle = async () => { const c = await sheet(); await page.touchscreen.tap(PHONE.width / 2, c.top + 8); };
      await glide('All stops', () => page.evaluate(() => document.querySelector('#panel .panel-more')?.click()), 2);
      await glide('Fewer stops', () => page.evaluate(() => document.querySelector('#panel .panel-more')?.click()), 1);
      await glide('handle tap: half to low', tapHandle, 0);
      await glide('handle tap: low to half', tapHandle, 1);
      await setLevel(page, 2);
      await settle();
      await glide('a quick swipe down from full', () => drag([80, 160], { fast: true }), 1);
      await setLevel(page, 2);
      await settle();
      // (one step: full to half, then rest; Max, 2026-11-24 "it should compact, not close it")
      await glide('handle tap: full to half', tapHandle, 1);
      await glide('handle tap: half to low, again', tapHandle, 0);
    }

    // ---- 4. The head (Max's phone, 2026-11-23: the handle "seems to hit it but doesn't respond", the sheet hard to
    // lower) and a group's list opening tall enough for its rows ----
    if (!(await openCard())) fails.push('setup: no train page for the head');
    else {
      await setLevel(page, 0);
      await settle();
      // the handle's target: the grip over the map and the handle, top to bottom, at the middle
      const hit = await page.evaluate(() => {
        const top = document.getElementById('sheet').getBoundingClientRect().top, x = innerWidth / 2;
        const ok = y => { const e = document.elementFromPoint(x, y); return Boolean(e && (e.id === 'sheet-grip' || e.closest('.sh-grab'))); };
        let a = top, b = top;
        while (ok(a - 1)) a--;
        while (ok(b + 1)) b++;
        return { tall: b - a + 1, from: Math.round(a - top), to: Math.round(b - top) };
      });
      if (hit.tall < 44) fails.push(`4 the handle's target is ${hit.tall} px tall (${hit.from} to ${hit.to} px from the sheet's top), want 44`);
      notes.push(`4 the handle's target: ${hit.tall} px tall (${hit.from} to ${hit.to} px from the sheet's top)`);
      // a finger's tap that wanders 11 px (no click comes then): on the grip above the sheet, low → half
      const wander = async (x, y) => { const ts = page.touchscreen; await ts.touchStart(x, y); await sleep(30); await ts.touchMove(x, y + 6); await sleep(30); await ts.touchMove(x + 3, y + 11); await sleep(40); await ts.touchEnd(); await sleep(600); };
      let c = await sheet();
      await wander(PHONE.width / 2, c.top - 14);
      c = await sheet();
      if (c.level !== 1) fails.push(`4 a wandering tap on the grip above the sheet at low: height ${c.level}, wanted 1`);
      // a tap on the head (the card's top line, its number: no bar since 2026-11-23; the gap before its buttons can be
      // a few px, a finger there lands on Share): half → low
      const gap = await page.evaluate(() => { const r = document.querySelector('#panel .panel-title strong').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      // (the height when the tap's own click comes is said too: "height 1" alone did not tell a tap that did nothing from
      // one that lowered the card and whose click raised it again before a frame was drawn, 2026-12-05)
      await page.evaluate(() => { window.__tapClick = null; document.addEventListener('click', (e) => { window.__tapClick = { level: window.__stack.level, on: e.target.tagName }; }, { capture: true, once: true }); });
      await page.touchscreen.tap(gap.x, gap.y);
      await sleep(600);
      c = await settle();
      const click = await page.evaluate(() => window.__tapClick);
      if (c.level !== 0) fails.push(`4 a tap on the card's top line (its number) at half: height ${c.level}, wanted 0 (${click ? `when the tap's click came, on ${click.on}, the height was ${click.level}` : 'no click came'})`);
      // a pull down of 110 px from the head at full, held still: lowered (it came back up to full, the nearest height)
      await setLevel(page, 2);
      await settle();
      await drag([30, 70, 110], { hold: 200 });
      c = await sheet();
      if (c.level !== 1) fails.push(`4 a pull down of 110 px from the head at full: height ${c.level}, wanted 1`);
      else notes.push('4 a pull down of 110 px from the head at full: half');
      // Home's search field pulled up by a finger: nothing (Home is the search bar alone, strictly the search: Max's pick
      // C, 2026-11-25, "Search bar strict for searching"; it rose to an empty half until 2026-11-26)
      await toRest(page);
      const f = await page.evaluate(() => { const r = document.getElementById('search').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      await page.touchscreen.touchStart(f.x, f.y);
      for (let k = 1; k <= 12; k++) { await page.touchscreen.touchMove(f.x, f.y - k * 25); await sleep(16); }
      await sleep(200);
      await page.touchscreen.touchEnd();
      await sleep(600);
      const s4 = await sheetState(page), searching = await page.evaluate(() => window.__stack.searching);
      if (s4.level !== 0 || searching) fails.push(`4 Home's field pulled up 300 px: height ${s4.level} (want 0, at rest), the search ${searching ? 'opened' : 'closed'}`);
      else notes.push('4 Home\'s field pulled up 300 px: stays at rest, no search');
      await toRest(page);
      // a group's list ("N trains here"): opens at half showing all its rows, or as tall as half when they don't fit
      await page.evaluate(() => window.__map.jumpTo({ center: [17.9, 59.3], zoom: 7 }));
      await sleep(2500);
      for (const want of [2, 6]) {
        const n = await page.evaluate(async (want) => {
          const m = window.__map, gs = m.queryRenderedFeatures({ layers: ['train-labels'] }).filter(g => g.properties.cluster_id !== undefined && (want === 2 ? g.properties.point_count === 2 : g.properties.point_count >= want));
          for (const g of gs) {
            const leaves = await m.getSource('train-groups').getClusterLeaves(g.properties.cluster_id, 200, 0);
            const ids = new Set(leaves.map(l => l.properties.id));
            const dot = m.queryRenderedFeatures({ layers: ['train-dots'] }).find(d => ids.has(d.properties.id));
            if (!dot) continue;
            const q = m.project(dot.geometry.coordinates);
            m.fire('click', { point: q, lngLat: m.unproject(q), originalEvent: new MouseEvent('click') });
            return leaves.length;
          }
          return 0;
        }, want);
        if (!n) { notes.push(`4 no group of ${want === 2 ? '2' : `${want}+`} trains on screen: its list not checked`); continue; }
        await until(page, () => String(window.__stack.top()).startsWith('pick:'), 3000);
        await sleep(700);
        const p = await page.evaluate(() => {
          const rows = [...document.querySelectorAll('#picker [data-i]')].map(b => b.getBoundingClientRect().bottom);
          return { level: window.__stack.level, h: Math.round(innerHeight - document.getElementById('sheet').getBoundingClientRect().top), half: Math.round(innerHeight * 0.5),
            rows: rows.length, shown: rows.filter(y => y <= innerHeight).length };
        });
        const good = p.level === 1 && (p.shown === p.rows || p.h >= p.half - 10);
        if (!good) fails.push(`4 "${n} trains here": height ${p.level}, ${p.h} px, ${p.shown} of ${p.rows} rows shown`);
        notes.push(`4 "${n} trains here" opens at ${p.h} px: ${p.shown} of ${p.rows} rows shown`);
        await page.screenshot({ path: `shots/test-0117/picker-${n}.jpg`, quality: 85 });
        await toRest(page);
      }
    }
  }

  // ---- 5. The chips' cards (Sparade, Statistik; Störningar needs live data): opened at full, as tall as they are, and a finger
  // on the chip row in the card's head pulls the card like the rest of it (Max, 2026-11-26: "Whole card should respond
  // to swipe"; "all three have different height of fully expanded"; a phone) ----
  {
    const heights = {};
    for (const key of ['saved', 'stats']) {
      await toRest(page);
      await openChip(page, key);
      // (opened at full, only as tall as it is: the room under its content, or it scrolls; Max, 2026-11-26: "Statistics on
      // phone still doesn't open fully expanded like I asked")
      heights[key] = await page.evaluate(() => {
        const pg = document.querySelector('#sheet .pg:last-child');
        let end = 0; for (const c of pg.children) if (c.offsetHeight && !c.hasAttribute('data-spacer')) end = Math.max(end, c.getBoundingClientRect().bottom);
        return { level: window.__stack.level, room: Math.round(innerHeight - end), scrolls: pg.scrollHeight > pg.clientHeight + 1 };
      });
      for (const dy of [-200, 200]) {
        if (await page.evaluate(k => window.__stack.top() !== k, key)) await openChip(page, key);
        await setLevel(page, 1);
        const c = await page.evaluate(() => { const b = document.querySelector('#sheet .sh-chips [data-chip]').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
        await page.touchscreen.touchStart(c.x, c.y);
        for (let i = 1; i <= 10; i++) { await page.touchscreen.touchMove(c.x, c.y + dy * i / 10); await sleep(25); }
        await sleep(150); await page.touchscreen.touchEnd(); await sleep(900);
        const s = await page.evaluate(() => ({ top: window.__stack.top(), level: window.__stack.level, one: Math.abs(window.__stack.heights[1] - window.__stack.heights[2]) <= 2 }));
        // (up: at full, or a card short enough that its half is its full: nowhere higher to go)
        const good = dy < 0 ? s.top === key && (s.level === 2 || s.one) : s.top === 'home';
        if (!good) fails.push(`5 ${key}: its chip row pulled ${dy < 0 ? 'up' : 'down'} 200 px: ${s.top} at level ${s.level}`);
      }
    }
    for (const [k, h] of Object.entries(heights)) {
      if (h.level !== 2 || (!h.scrolls && h.room > 60)) fails.push(`5 ${k} opened at level ${h.level} (want 2, full), ${h.scrolls ? 'scrolling' : `${h.room} px under its content`}`);
      else notes.push(`5 ${k} opens at full, ${h.scrolls ? 'scrolling (taller than the screen)' : `${h.room} px under its content (the bar's room included)`}; its chip row pulls it up and down`);
    }
    // Statistics scrolled to its end, on phones of several heights (Max's phone, 2026-12-05: "Statistics can never reach
    // the bottom": a full within 60 px of the page's half was taken as its half, so the sheet stopped short of the
    // screen's full while the page, as tall as the screen, scrolled under it: its end stayed under the edge, "More ⌄"
    // for ever): its last part ends above the sheet's shown edge, and no "more below".
    for (const height of [851, 760, 700, 640, 560]) {
      await page.setViewport({ ...PHONE, height });
      await sleep(600);
      await toRest(page);
      await openChip(page, 'stats');
      await sleep(1500);
      const e = await page.evaluate(async () => {
        const pg = document.querySelector('#sheet .pg:last-child');
        pg.scrollTop = pg.scrollHeight;
        await new Promise(r => setTimeout(r, 900));
        let last = 0; for (const c of pg.querySelectorAll('*')) if (c.offsetHeight && !c.closest('[data-spacer]')) last = Math.max(last, c.getBoundingClientRect().bottom);
        const sheet = document.getElementById('sheet'), shown = Math.min(innerHeight, sheet.getBoundingClientRect().top + window.__stack.heights[window.__stack.level]);
        return { level: window.__stack.level, h: window.__stack.heights.map(Math.round), last: Math.round(last), shown: Math.round(shown), more: sheet.classList.contains('more-below') };
      });
      if (e.more || e.last > e.shown + 1) fails.push(`5 statistics at ${PHONE.width}×${height}, scrolled to its end: its last part ends at ${e.last} px, the sheet shows to ${e.shown}${e.more ? ', "more below" still on' : ''} (level ${e.level}, heights ${e.h.join('/')})`);
      else notes.push(`5 statistics at ${PHONE.width}×${height} scrolled to its end: all of it shown (to ${e.last} px of ${e.shown}, level ${e.level})`);
    }
    await page.setViewport(PHONE);
    await sleep(600);
    await toRest(page);
  }

  // ---- 6. A list that scrolls by itself inside the card at full (the card's "to …" chooser on a long route): scrolled
  // down, a finger pulled down inside it scrolls the list back up and the sheet stays; at the list's top the same pull
  // moves the sheet, as anywhere on the page (the review before version 1, r4-3: the page itself being at its top, the
  // pull moved the sheet, so such a list could be scrolled down but never back up) ----
  {
    const numbers = await page.evaluate(() => [...new Set(window.__trains.reports().map(x => String(x?.number ?? '')).filter(Boolean))].slice(0, 20));
    let room = 0, tried = 0;
    for (const number of numbers) {
      await toRest(page);
      if (!(await openTrainByNumber(page, number))) continue;
      if (!(await until(page, () => Boolean(document.querySelector('#panel button.cd-stop')), 2500))) continue;
      tried++;
      await setLevel(page, 2);
      await settle();
      await page.evaluate(() => document.querySelector('#panel button.cd-stop')?.click());
      await until(page, () => Boolean(document.querySelector('#panel .cd-list')) && !document.querySelector('#panel .cd-pick.opening'), 2000);
      await settle();
      room = await page.evaluate(() => { const l = document.querySelector('#panel .cd-list'); return l ? l.scrollHeight - l.clientHeight : 0; });
      if (room >= 150) break;
    }
    if (room < 150) fails.push(`6 setup: no train whose "to …" chooser scrolls by 150 px (${tried} cards tried, the last one's by ${room} px)`);
    else {
      // (the finger: 120 px down inside the list, held still, lifted; what the list and the sheet did)
      const pull = async (toEnd) => {
        const at = await page.evaluate((toEnd) => {
          const l = document.querySelector('#panel .cd-list'), pg = l.closest('.pg');
          pg.scrollTop = 0; l.scrollTop = toEnd ? l.scrollHeight : 0;
          const r = l.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + 30, list: l.scrollTop, page: pg.scrollTop, shown: r.top >= 0 && r.top + 160 <= Math.min(innerHeight, r.bottom) };
        }, toEnd);
        await sleep(300);
        const a = await sheet(), ts = page.touchscreen;
        await ts.touchStart(at.x, at.y);
        for (let i = 1; i <= 8; i++) { await ts.touchMove(at.x, at.y + i * 15); await sleep(16); }
        await sleep(150);
        const held = await sheet();
        await ts.touchEnd();
        const b = await settle();
        const list = await page.evaluate(() => document.querySelector('#panel .cd-list')?.scrollTop ?? null);
        return { at, a, held, b, list };
      };
      const p = await pull(true);
      const said = `the list from ${Math.round(p.at.list)} to ${p.list === null ? 'gone' : Math.round(p.list)} px, the sheet ${p.a.h} px, ${p.held.h} under the finger, ${p.b.h} after (height ${p.b.level})`;
      if (!p.at.shown || p.at.page > 0) fails.push(`6 setup: the chooser's list is not on screen with the page at its top (page at ${p.at.page} px)`);
      else if (p.b.key !== p.a.key || p.b.level !== 2 || Math.abs(p.held.h - p.a.h) > 3 || Math.abs(p.b.h - p.a.h) > 3 || p.list === null || p.list > p.at.list - 40)
        fails.push(`6 the chooser scrolled down, a finger pulled 120 px down in it (want the list scrolled up, the sheet still): ${said}`);
      else notes.push(`6 the chooser scrolled down, a finger pulled 120 px down in it: ${said}`);
      // (a guard: at the list's top the pull is the sheet's, as before)
      if (p.b.level === 2 && p.list !== null) {
        const q = await pull(false);
        if (q.held.h > q.a.h - 40) fails.push(`6 the chooser at its top, a finger pulled 120 px down in it: the sheet ${q.a.h} px, ${q.held.h} under the finger (want it pulled down)`);
        else notes.push(`6 the chooser at its top, the same pull: the sheet from ${q.a.h} to ${q.held.h} px under the finger`);
      }
    }
    await toRest(page);
  }
  if (page.errors.length) fails.push('page errors: ' + page.errors.slice(0, 3).join(' | '));
} finally { await browser.close(); }
for (const n of notes) console.log('  ' + n);
console.log(fails.length ? `sheet-check FAILED:\n  ${fails.join('\n  ')}` : 'sheet-check ok: the search fits with the keyboard up, the sheet comes back, pulls to its heights and home, every height change glides');
process.exit(fails.length ? 1 : 0);
