// Every move goes in one go and comes back as it was (Max, 2026-11-21: the station card "bounces twice", the search
// "jumps around"; "Feels tedious to click through the whole app and always find some strange edge cases"). A sweep
// through the app at phone size: the one sheet (2026-11-22, src/stack.js), the train card and the board inside it
// (they glide their own height), ☰'s menu, the trail, the line above the bar, the map's buttons and the scale slider
// are read each frame during each step.
//   bounce  a move that turns around (down, up, down) in its top edge or height;
//   step    the sheet reaching its height in one step instead of a glide;
//   state   a height or page that doesn't come back (the sheet raised by hand, after the messages or the search).
// The phone's keyboard is stood in for by the page 430 px shorter (interactive-widget=resizes-content). Big single
// steps are not counted: the test browser drops frames (two at once, a 300 px glide shows a 250 px step), a phone
// doesn't. A drag here is a slow finger held still before it lifts (the test browser's touches come too slowly to be
// a swipe): the sheet goes to the nearest height. KNOWN: bounces found and waiting for Max's word, printed as notes.
// A live train's card opened (three steps of part 2): its content changing by itself and the sheet following it is
// not a bounce, told apart by the card's content read each frame and printed as a note (act's live).
//   1. the recorded weekday evening (17 Nov): a train's page and its parts, drags, a station over it and back, the
//      search with the keyboard, a long pull down, ☰'s menu, Statistik (its chip) pulled up, a company, Settings,
//      Connection;
//   2. live, Uppsala C (it usually has a message): its message, the handle, the board's search (the keyboard up and
//      down while searching), trains picked from the board, the disruptions, the heights coming back.
// node tools/sheet-moves-check.mjs (with npm run dev; PAGE= for another port).
import { launch, sleep, PHONE, CARD_HOUR } from './lib/browser.mjs';
import { waitForMap, until, toRest, setLevel, openSearch, typeSearch, openMenu, openFromMenu, openConnection, openDisruptions, back, HOME, pageSel } from './lib/screen.mjs';

const WATCH = [['the sheet', '#sheet'], ['the card', '#panel'], ['the board', '#board'], ['☰', '#nav'], ['the line', '#line'],
  ['the map buttons', '.maplibregl-ctrl-bottom-right'], ['the slider', '.scale']];
const fails = [], notes = [];
const KNOWN = [   // [the step, the element, what it is]: none now
];
let steps = 0, missed = false;   // missed: a tap on a train missed and the next one was tapped (two moves, not judged)
const browser = await launch();
let page = null;
try {
  const start = async (hash) => {
    if (page) await page.close();
    page = await waitForMap(browser, hash);
    await until(page, () => (window.__trains?.count ?? 0) > 20, 30000);
    await sleep(2500);
    // every frame: each shown element's top and height
    await page.evaluate((watch) => {
      window.__rec = null;
      const loop = () => {
        if (window.__rec) {
          const row = { t: performance.now() };
          for (const [name, sel] of watch) {
            const e = document.querySelector(sel);
            if (!e || e.hidden || !e.isConnected || getComputedStyle(e).visibility === 'hidden' || Number(getComputedStyle(e).opacity) < 0.05) continue;
            const r = e.getBoundingClientRect(); if (r.height) row[name] = [Math.round(r.top), Math.round(r.height)];
          }
          // (the train card's content, to tell it changing from a move: how far down its "More" lies from its top, what
          // lies above it with each part's height, and the look it is in; only while the card is in, see act's live)
          const p = document.getElementById('panel'), more = p && !p.hidden ? p.querySelector('.panel-more') : null;
          if (more && more.offsetParent) row.content = { c: Math.round(more.getBoundingClientRect().bottom - p.getBoundingClientRect().top),
            ctx: `${window.__stack.level}|${window.__stack.top()}|${p.className}`,
            parts: [...p.children].filter(e => e.offsetHeight && (e.compareDocumentPosition(more) & 4)).map(e => `${(e.getAttribute('class') ?? '').trim().split(/\s+/).join('.') || e.tagName.toLowerCase()} ${e.offsetHeight}`) };
          window.__rec.push(row);
        }
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    }, WATCH);
  };

  // One step: what it does, then every shown element's frames looked at. Returns the frames.
  // live: a live train's card is opened and nothing else is done (TODO 63). Its content can change by itself once it is
  // in (a line coming or going with the live data) and the sheet follows: taller at once, shorter after two of its
  // ticks (src/stack.js fit). That was counted as a bounce when it came as the glide ended: the card 332 → 289 px, the
  // map's buttons 485 → 442 px. So in such a step a turn is not counted when the card's own content, read each frame,
  // changed in the 2.6 s before it (the card in before and after, in the same look, at the same level) and the element
  // turned back by no more than the content changed (8 px of rounding; the sheet's and the card's direction must be the
  // content's; one turn per element and edge for each change). It is printed as a note with the parts that came or
  // went. A turn with the content unchanged, or by more than it changed, fails as before.
  async function act(name, fn, ms = 1400, { live = false } = {}) {
    steps++;
    // (the resting place first: the last step's glide ended, so its tail isn't read as this step's turn)
    await page.evaluate(() => new Promise((done) => { let last = null, still = 0, n = 0; const s = document.getElementById('sheet');
      const f = () => { const y = Math.round(s.getBoundingClientRect().top); still = y === last ? still + 1 : 0; last = y; if (still >= 6 || ++n > 120) done(); else requestAnimationFrame(f); }; requestAnimationFrame(f); }));
    await page.evaluate(() => { window.__rec = []; });
    missed = false;
    await sleep(120);
    try { await fn(); } catch (e) { fails.push(`${name}: ${e.message.split('\n')[0]}`); }
    await sleep(ms);
    const rec = await page.evaluate(() => { const r = window.__rec; window.__rec = null; return r; });
    if (missed) { notes.push(`${name}: the tap missed a moving train, the next one tapped (its moves not judged)`); return rec; }
    // the card's content changing by itself (live): from one frame to the next, a change over several frames as one
    const changes = [];
    if (live) {
      let prev = null, run = null;
      for (const r of rec) {
        const c = r.content ?? null, dc = c && prev && c.ctx === prev.ctx ? c.c - prev.c : 0;
        if (dc && run && Math.sign(dc) === Math.sign(run.dc)) { run.dc += dc; run.to = c.c; run.after = c.parts; }
        else if (dc) changes.push(run = { t: r.t, dc, from: prev.c, to: c.c, before: prev.parts, after: c.parts, used: new Set(), followed: [] });
        else run = null;
        prev = c;
      }
    }
    const keys = new Set(rec.flatMap(r => Object.keys(r).filter(k => k !== 't' && k !== 'content')));
    for (const k of keys) {
      const s = rec.filter(r => r[k]).map(r => ({ t: r.t, top: r[k][0], h: r[k][1] }));
      for (const dim of ['top', 'h']) {
        let turns = 0, dir = 0;
        for (let i = 1; i < s.length; i++) {
          const d = s[i][dim] - s[i - 1][dim], sg = Math.sign(d);
          if (sg && dir && sg !== dir && Math.abs(d) > 2) {
            // (how far it went after turning, to where it turns again or the frames end; taller content: the sheet's
            // and the card's height up, the sheet's top edge up the screen)
            let j = i; while (j + 1 < s.length && Math.sign(s[j + 1][dim] - s[j][dim]) !== -sg) j++;
            const went = s[j][dim] - s[i - 1][dim];
            const way = k === 'the sheet' ? (dim === 'h' ? 1 : -1) : k === 'the card' && dim === 'h' ? 1 : 0;
            const ch = changes.find(c => !c.used.has(k + dim) && s[i].t >= c.t && s[i].t - c.t <= 2600 && Math.abs(went) <= Math.abs(c.dc) + 8 && (!way || Math.sign(went) === way * Math.sign(c.dc)));
            if (ch) { ch.used.add(k + dim); ch.followed.push(`${k} ${dim === 'top' ? 'top edge' : 'height'} ${went > 0 ? '+' : '−'}${Math.abs(went)} px`); }
            else turns++;
          }
          if (sg) dir = sg;
        }
        if (!turns) continue;
        const path = s.map(x => x[dim]).filter((v, i, a) => i === 0 || v !== a[i - 1]);
        const what = `${name}: ${k} ${dim === 'top' ? 'top edge' : 'height'}`;
        const known = KNOWN.find(([st, e]) => st.test(name) && e.test(what.slice(name.length)));
        if (known) notes.push(`known (waiting for Max): ${what}, ${known[2]}`);
        else fails.push(`bounce ${what} turned ${turns} times (${path.slice(0, 40).join(' ')})`);
      }
    }
    for (const c of changes) {
      if (!c.followed.length) continue;
      const came = c.after.filter(x => !c.before.includes(x)), gone = c.before.filter(x => !c.after.includes(x));
      notes.push(`${name}: the live card's content changed by itself once it was in, ${c.dc > 0 ? '+' : '−'}${Math.abs(c.dc)} px (to "More" ${c.from} → ${c.to} px; came: ${came.join(', ') || '-'}; went: ${gone.join(', ') || '-'}), and what followed it is not counted as a bounce: ${c.followed.join(', ')}`);
    }
    return rec;
  }
  const state = (cond, what) => { steps++; if (!cond) fails.push(`state ${what}`); };
  const ev = f => () => page.evaluate(f);
  const level = () => page.evaluate(() => window.__stack.level);
  const top = () => page.evaluate(() => window.__stack.top());
  const has = sel => page.evaluate(s => Boolean(document.querySelector(s)), sel);
  // a tap on the handle (a finger: src/stack.js toggles low ↔ half, from full to half; 2026-11-24)
  const tapHandle = async () => { const r = await page.evaluate(() => { const b = document.querySelector('#sheet .sh-grab').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }); await page.touchscreen.tap(r.x, r.y); };
  // a finger on the handle moved by dy, held still, lifted
  const drag = dy => async () => {
    const r = await page.evaluate(() => { const b = document.querySelector('#sheet .sh-grab').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
    const to = Math.max(8, Math.min(PHONE.height - 8, r.y + dy)), n = 12;
    await page.touchscreen.touchStart(r.x, r.y);
    for (let k = 1; k <= n; k++) { await page.touchscreen.touchMove(r.x, r.y + (to - r.y) * k / n); await sleep(16); }
    await sleep(200);
    await page.touchscreen.touchEnd();
  };
  const kbUp = () => page.setViewport({ ...PHONE, height: PHONE.height - 430 });
  const kbDown = () => page.setViewport(PHONE);
  // A train on the map (its number over 1000 if one shows: a long-distance or regional one), the k-th one, in the free
  // map above the sheet.
  const tapTrain = async (k = 0, tries = 0) => {
    // (clear of disruption signs within 20 px and of the page's labels and names on the point itself: a tap that missed a moving train hit a
    // sign beside it and opened the disruptions, 2026-12-02)
    const p = await page.evaluate((n) => { const clear = (q) => !window.__map.queryRenderedFeatures([[q.x - 20, q.y - 20], [q.x + 20, q.y + 20]], { layers: ['disruption-icons', 'disruption-rings'].filter(l => window.__map.getLayer(l)) }).length
        && ![...document.querySelectorAll('.station-name, .past-label')].some((e) => { const r = e.getBoundingClientRect(); return r.right > q.x - 6 && r.left < q.x + 6 && r.bottom > q.y - 6 && r.top < q.y + 6; });   // (over the tap point itself; a train's own label lies under it)
      const all = window.__map.queryRenderedFeatures({ layers: ['train-dots'] }).filter((f) => { const q = window.__map.project(f.geometry.coordinates);
      return q.y > 60 && q.y < innerHeight - window.__stack.heights[window.__stack.level] - 20 && q.x > 20 && q.x < innerWidth - 70 && clear(q); });
      const big = all.filter(x => window.__trains.get(x.properties.id)?.number > 1000), fs = big.length ? big : all;
      if (!fs.length) return null; const q = window.__map.project(fs[n % fs.length].geometry.coordinates); return { x: q.x, y: q.y }; }, k);
    if (!p) throw new Error('no train in view (' + await page.evaluate(() => `dots ${window.__map.queryRenderedFeatures({ layers: ['train-dots'] }).length}, line ${document.getElementById('line').dataset.id || '-'}, top ${window.__stack.top()} at ${window.__stack.level}, sheet ${window.__stack.heights.join('/')}, zoom ${window.__map.getZoom().toFixed(1)}`) + ')');
    const before = await top();
    await page.touchscreen.tap(p.x, p.y);
    // (the map follows the open train, so a tap can miss: the next train then; its card waited for up to 4 s, not a
    // fixed 1.2 s: the release's check on a busy PC read Home before the card had come, 2026-11-27)
    let now = before;
    for (let t0 = Date.now(); Date.now() - t0 < 4000; await sleep(200)) { now = await top(); if (now.startsWith('train:') && now !== before) break; }
    await sleep(400);
    if ((now.startsWith('train:') && now !== before) || tries > 3) return;
    missed = true;
    await tapTrain(k + 1, tries + 1);
  };
  // The sheet reaches its height in a glide: its last move isn't one step of 16 px or more with the sheet still
  // before and after (a dropped frame or two still shows as a glide's few steps).
  const glides = (rec, what) => {
    const h = rec.filter(r => r['the sheet']).map(r => r['the sheet'][0]);
    let last = -1;
    for (let i = 1; i < h.length; i++) if (h[i] !== h[i - 1]) last = i;
    const d = last > 0 ? Math.abs(h[last] - h[last - 1]) : 0;
    const before = last > 0 ? h.slice(Math.max(0, last - 4), last) : [];
    state(!(d >= 16 && before.length >= 3 && before.every(v => v === h[last - 1])), `${what}: the sheet reached its height in one step of ${d} px (${h.filter((v, i, a) => i === 0 || v !== a[i - 1]).join(' ')})`);
  };

  // ---- 1. the recorded evening ----
  await start({ replay: CARD_HOUR, lang: 'sv', view: '11/59.33/18.06' });
  glides(await act('train: opened by a tap', () => tapTrain(0), 3000), 'train: opened by a tap');
  if (!(await top()).startsWith('train:')) fails.push('the train\'s page did not open');
  else {
    for (let t0 = Date.now(); Date.now() - t0 < 15000; await sleep(300)) if (await has('#panel .panel-more')) break;
    glides(await act('train: All stops', ev(() => document.querySelector('#panel .panel-more').click())), 'train: All stops');
    await act('train: i', ev(() => document.querySelector('#panel .panel-info')?.click()));
    await act('train: i back', ev(() => document.querySelector('#panel .panel-info')?.click()));
    await act('train: Fewer stops', ev(() => document.querySelector('#panel .panel-more').click()));
    await act('train: the handle to low', tapHandle);
    state((await level()) === 0, `train: a tap on the handle at half left the sheet at ${await level()}`);
    await act('train: the handle back to half', tapHandle);
    state((await level()) === 1, `train: a tap on the handle at low left the sheet at ${await level()}`);
    await act('train: the stops ahead open', ev(() => document.querySelector('#panel .cd-stop')?.click()));
    await act('train: the stops ahead closed', ev(() => document.querySelector('#panel .cd-stop')?.click()));
    await act('train: a drag up of 250 px', drag(-250));
    state((await level()) === 2, `train: a drag up of 250 px left the sheet at ${await level()}`);
    await act('train: a drag down of 250 px', drag(250));
    state((await level()) === 1, `train: a drag down of 250 px from full left the sheet at ${await level()}`);
    await act('train: another train', () => tapTrain(3), 3000);
    // a page over an expanded card, then back
    await act('train: expanded', ev(() => window.__stack.setLevel(2)));
    const was = { key: await top(), level: await level() };
    await act('over a card: a station from its stops', ev(() => [...document.querySelectorAll('#panel .tl-row[data-sig]')].at(-1)?.click()), 2000);
    const over = await top();
    await act('over a card: back', ev(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))), 2000);
    state((await top()) === was.key && (await level()) === was.level, `train: expanded (${was.level}) under ${over}, back as ${await top()} at ${await level()}`);
    // a long pull down: every page closed
    await act('train: a long pull down', async () => { await page.evaluate(() => window.__stack.setLevel(0)); await sleep(500); await drag(200)(); }, 1500);
    state((await top()) === 'home' && (await level()) === 0, `train: a long pull down left ${await top()} at ${await level()}`);
  }
  // the search with the keyboard, from Home (at rest: Home has no other height since the start chips, 2026-11-25; from
  // Home at half until then)
  await toRest(page);
  await act('the search: open', ev(() => document.getElementById('search').focus()), 1000);
  await act('the search: the keyboard up', kbUp, 1200);
  await act('the search: typed', () => page.type('#search', '12'), 1000);
  await act('the search: the keyboard down', kbDown, 1200);
  await act('the search: Cancel', ev(() => document.querySelector('#sheet .sh-cancel').click()), 1200);
  state((await level()) === 0 && !(await page.evaluate(() => window.__stack.searching)), `the search closed: Home at ${await level()} (it was at rest)`);
  await toRest(page);
  // ☰'s menu and its pages
  await act('☰: open', ev(() => document.getElementById('nav-button').click()), 700);
  await act('☰: closed by ☰', ev(() => document.getElementById('nav-button').click()), 700);
  // Statistik, the chip's card (Home pulled up until 2026-11-25)
  await act('Statistik: opened by its chip', ev(() => document.querySelector('#chips [data-chip="stats"]')?.click()), 1800);
  state((await top()) === 'stats', `the chip Statistik: ${await top()} on top`);
  await act('Statistik: pulled up', ev(() => window.__stack.setLevel(2)), 1800);
  await act('Statistik: a company', ev(() => document.querySelector('#sheet .pg[data-key="stats"] [data-filter="brand"]:not([data-v=""])')?.click()), 1800);
  await act('the company: back', ev(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))), 1500);
  // (a company tapped on Statistik filters the map until the × on the line since 2026-11-23: let go, or later steps find no train)
  await act('the company: its filter off (×)', ev(() => document.querySelector('#line .line-x')?.click()), 1000);
  await act('Statistik: a long pull down', drag(700), 1500);
  state((await top()) === 'home' && (await level()) === 0, `Statistik: a long pull down left ${await top()} at ${await level()}`);
  await act('Settings: open', ev(() => { document.getElementById('nav-button').click(); document.getElementById('open-settings').click(); }), 1500);
  await act('Settings: dark', ev(() => document.querySelector('#settings-page [data-key="theme"] [data-v="dark"]')?.click()), 2500);
  await act('Settings: light', ev(() => document.querySelector('#settings-page [data-key="theme"] [data-v="light"]')?.click()), 2500);
  await act('Settings: back', ev(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))), 1200);
  await act('Anslutning: open', ev(() => document.getElementById('status')?.click()), 1500);
  await act('Anslutning: back', ev(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))), 1200);
  state((await top()) === 'home', `Anslutning closed: ${await top()} on top`);

  // ---- 2. live: a station's board ----
  await start({ lang: 'sv', view: '10/59.33/18.06' });
  const openBoard = async () => {   // (through the search, the field typed by hand)
    await openSearch(page);
    await typeSearch(page, 'Uppsala C');
    await until(page, () => [...document.querySelectorAll('#search-results [data-go^="station:"]')].find(b => b.textContent.includes('Uppsala C')), 8000);
    await sleep(300);
    await page.evaluate(() => [...document.querySelectorAll('#search-results [data-go^="station:"]')].find(b => b.textContent.includes('Uppsala C'))?.click());
    for (let t0 = Date.now(); Date.now() - t0 < 15000; await sleep(300)) if (await has('#board .bd-row')) break;
    await sleep(800);
  };
  await act('the search: open', ev(() => document.getElementById('search').focus()), 800);
  await act('the search: the keyboard up', kbUp, 800);
  await page.type('#search', 'Uppsala C');
  // (its result clicked once it is there: on a busy PC 0.8 s was too soon and the board never opened, the release's
  // check of 2026-11-27)
  await until(page, () => [...document.querySelectorAll('#search-results [data-go^="station:"]')].find(b => b.textContent.includes('Uppsala C')), 8000);
  await sleep(300);
  await act('the search: the keyboard down', kbDown, 800);
  await act('board: opened from the search', ev(() => [...document.querySelectorAll('#search-results [data-go^="station:"]')].find(b => b.textContent.includes('Uppsala C'))?.click()), 2500);
  for (let t0 = Date.now(); Date.now() - t0 < 15000; await sleep(300)) if (await has('#board .bd-row')) break;
  for (let t0 = Date.now(); Date.now() - t0 < 6000; await sleep(300)) if (await has('#board .board-msgs-toggle')) break;
  await sleep(800);
  const message = await has('#board .board-msgs-toggle');
  const msgClick = ev(() => document.querySelector('#board .board-msgs-toggle').click());
  const find = ev(() => document.querySelector('#board .board-find').click());
  if (message) {
    await act('board: its message open', msgClick);
    await act('board: Ankomster with the message open', ev(() => document.querySelector('#board [data-act="Ankomst"]').click()), 2000);
    await act('board: its message closed', msgClick);
    state((await level()) === 1, `board: at half, its message open and closed: left at ${await level()}`);
    await act('board: Avgångar', ev(() => document.querySelector('#board [data-act="Avgang"]').click()), 2000);
    await act('board: pulled to full', drag(-320));
    await act('board: at full, its message open', msgClick);
    await act('board: at full, its message closed', msgClick);
    state((await level()) === 2, `board: raised to full by hand, its message open and closed: came back at ${await level()}`);
    await act('board: down to half', ev(() => window.__stack.setLevel(1)));
  } else notes.push('the board\'s message not checked: Uppsala C has none now');
  // the board's search, from half
  await act('board: the search from half', find, 2500);
  await act('board: the keyboard up while searching', kbUp, 1200);
  await act('board: typed while searching', () => page.type('#board .board-q', 'sto'), 800);
  await act('board: the keyboard down while searching', kbDown, 1200);
  await act('board: the search closed', find, 2500);
  state((await level()) === 1, `board: at half, the search opened and closed: left at ${await level()}`);
  // the board's search, from full
  await act('board: pulled to full', drag(-320));
  await act('board: the search at full', find, 2500);
  await act('board: the keyboard up (full)', kbUp, 1200);
  await act('board: the keyboard down (full)', kbDown, 1200);
  await act('board: that search closed', find, 2500);
  state((await level()) === 2, `board: raised to full by hand, the search opened and closed: came back at ${await level()}`);
  await act('board: down to half', ev(() => window.__stack.setLevel(1)));
  if (message) {   // the search folds the message (the field above the keyboard); closed, the sheet back at half
    await act('board: its message open again', msgClick);
    await act('board: the search with its message open', find, 2500);
    state(await has('#board .board-msg-list[hidden]'), 'board: the search did not fold the message');
    await act('board: that search closed', find, 2500);
    state((await level()) === 1, `board: at half, message, search, closed: left at ${await level()}`);
  }
  // a train picked from the board's rows: a page over it; back
  await act('board: a train from its rows', ev(() => document.querySelector('#board .bd-row')?.click()), 3000, { live: true });
  state((await top()).startsWith('train:'), `a train from the board's rows: ${await top()} on top`);
  await act('that train: back', ev(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))), 1500);
  state((await top()).startsWith('station:'), `back from the train: ${await top()} on top`);
  // a train picked from the board's search
  await act('board: the search again', find, 2500);
  await act('board: Ankomster while searching', ev(() => document.querySelector('#board [data-act="Ankomst"]').click()), 2500);
  await act('board: a train from the search', ev(() => document.querySelector('#board .board-found .bd-row:not(.gone)')?.click()), 3000, { live: true });
  await act('that train: back', ev(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))), 1500);
  await act('board: a long pull down', async () => { await page.evaluate(() => window.__stack.setLevel(0)); await sleep(500); await drag(200)(); }, 1500);
  state((await top()) === 'home', `board: a long pull down left ${await top()} on top`);
  // the disruptions (live only)
  if (await openDisruptions(page)) {
    await toRest(page);
    await act('Störningar: open', ev(() => document.querySelector('#chips [data-chip="dislist"]')?.click()), 1500);
    await act('Störningar: a fold', ev(() => document.querySelector('#sheet .pg[data-key="dislist"] .dis-fold')?.click()), 1200);
    await act('Störningar: a disruption', ev(() => [...document.querySelectorAll('#sheet .pg[data-key="dislist"] .dis-row')].find(r => !r.closest('.dis-works:not(.open)'))?.click()), 2000);
    await act('the disruption: back', ev(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))), 1500);
    await act('Störningar: a long pull down', async () => { await page.evaluate(() => window.__stack.setLevel(0)); await sleep(500); await drag(200)(); }, 1500);
    state((await top()) === 'home', `Störningar: a long pull down left ${await top()} on top`);
  } else notes.push('Störningar not checked: no disruption in force now');
  // the map's buttons where the sheet says: a train, a station from its stops over it, back
  await toRest(page);
  await page.evaluate(() => window.__map.jumpTo({ center: [18.06, 59.33], zoom: 10 }));
  await sleep(1500);
  // (live at night few trains run near Stockholm: further out then)
  for (const z of [9, 8, 7, 6, 5]) {
    if (await page.evaluate(() => window.__map.queryRenderedFeatures({ layers: ['train-dots'] }).length >= 4)) break;
    await page.evaluate(zz => window.__map.jumpTo({ center: zz > 6 ? [16.5, 59.3] : [16, 61], zoom: zz }), z);   // (deep at night: all of Sweden)
    await sleep(1500);
  }
  await act('a station over a train: a train', () => tapTrain(1), 3000, { live: true });
  await act('a station over a train: a station from its stops', async () => {
    for (let t0 = Date.now(); Date.now() - t0 < 8000; await sleep(300)) if (await has('#panel .tl-row[data-sig]')) break;
    await page.evaluate(() => [...document.querySelectorAll('#panel .tl-row[data-sig]')].at(-1)?.click());
  }, 2500);
  await act('a station over a train: back', ev(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))), 1500);
  // (read once the sheet stands: on live data the card's stops can still come in and move it; once failed so, 2026-11-25)
  await page.evaluate(() => window.__stack.whenSettled());
  // (and until the buttons' height has caught up: on a busy PC the chips' room came a moment after the sheet stood, the
  // round's check of 2026-11-30: 120 px for a 72 px sheet; alone it never did)
  // (back on Home the buttons stand over the start's chips, not on the sheet's edge: the sheet and the chips' room,
  // src/stack.js above; the check of 2026-11-30 before main came back to Home here, 120 px for a 72 px sheet and 48 px of
  // chips, and failed on a right value)
  const want = () => { const s = getComputedStyle(document.documentElement), home = window.__stack.top() === 'home';
    return `${Math.round(innerHeight - document.getElementById('sheet').getBoundingClientRect().top + (home ? parseFloat(s.getPropertyValue('--chips-h')) || 0 : 0))}px`; };
  await until(page, `(${want})() === getComputedStyle(document.documentElement).getPropertyValue('--sheet-h').trim()`, 3000);
  const h = await page.evaluate(w => { const s = getComputedStyle(document.documentElement);
    return [s.getPropertyValue('--sheet-h').trim(), eval(`(${w})()`), window.__stack.top(), s.getPropertyValue('--chips-h').trim()]; }, String(want));
  state(h[0] === h[1], `the map's buttons at ${h[0]}, the sheet (${h[2]}) and its chips (${h[3]}) ${h[1]} tall`);
  state(!page.errors.length, `page errors: ${page.errors.slice(0, 3).join(' | ')}`);
} finally {
  await browser.close();
}
for (const n of notes) console.log(`note ${n}`);
for (const f of fails) console.log(`FAIL ${f}`);
console.log(fails.length ? `sheet-moves-check: ${fails.length} failed` : `sheet-moves-check ok: ${steps} steps through the app, every move goes in one go and comes back as it was`);
process.exit(fails.length ? 1 : 0);
