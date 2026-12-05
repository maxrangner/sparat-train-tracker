// The sheet's ideas (build plan parts 3 and 6, 2026-11-23) on the phone-size page, on the replay of 17 Nov 16:00-18:00
// (CARD_HOUR, its routes saved: the boards and cards come from them): My trains (a trip made with the station picker,
// its page with the next train, "If it fails" and a cancelled train crossed out; the line above the bar and its tap; a
// trip with a change; Sparade (the chip's card) and its headings; New/Edit trip as a route (a pill is the search, dragged by its
// dots with a mouse and a finger, at most one change); a trip's and a change's page: pencil and bin, no star; "Save a trip from here" and the Peek tip on the first board), "Why are we standing?" on 531
// (Växelfel), Share (the copied-link way: the browser's share sheet taken away), "Add my change" pinned, Peek (a held
// station, then a plain tap still opens its board), "You seem to be on" (a fake location riding a recorded train:
// offered, the ride page; its next stop by the card's rules, on made-up stops and for a train standing at a station; the
// GPS watch off 5 minutes after the last tap on My location, held on by the offer and the ride page; an offer ended, and the watch then off, also when no fix comes any more;
// with the ride page open the offer kept through a time with no fixes, its line not put up over the page), a #train=531 link (opens it, leaves the address;
// the address changed to a #train= link with the page already open: that train opens too, also after the train style
// was changed in Settings), the shop window in landscape (starts when
// idle, a touch ends it, off in Settings).
// Not checkable here: a real phone's GPS, its share sheet, a charger, the Wake Lock, a real finger's hold.
// Run: PAGE=http://localhost:5181/ node tools/ideas-check.mjs [--shots <folder>] [--theme light|dark]
import { mkdirSync, existsSync, readFileSync } from 'node:fs';
import { launch, CARD_HOUR, sleep, PAGE, PHONE, openMap, address } from './lib/browser.mjs';
import { waitForMap, until, openTrainByNumber, openStationByName, toRest, setLevel, openChip, openFromMenu } from './lib/screen.mjs';
import { readPositions } from './lib/records.mjs';

const arg = name => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
const shotDir = arg('--shots'), theme = arg('--theme') ?? 'light', only = arg('--only');
const part = name => !only || only.split(',').includes(name);   // --only trips,train,peek,seem,link,shop
if (shotDir) mkdirSync(shotDir, { recursive: true });
let failed = 0;
const ok = (good, what) => { console.log(`${good ? 'ok  ' : 'FAIL'} ${what}`); if (!good) failed++; };
const shot = async (page, name) => { if (shotDir) await page.screenshot({ path: `${shotDir}/${theme}-${name}.png` }); };
if (!existsSync(`data/routes-${CARD_HOUR}.jsonl`)) { console.log(`ideas-check: no data/routes-${CARD_HOUR}.jsonl, nothing checked`); process.exit(3); }   // (3: not checked; tools/check.mjs)

const origin = new URL(PAGE).origin;
const browser = await launch();
await browser.defaultBrowserContext().overridePermissions(origin, ['geolocation', 'clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
// (the shop window off on the main page: this browser says it is charging, so an idle upright phone would start it)
const hash = { replay: CARD_HOUR, view: '11/55.68/13.1', train: 'toy', lang: 'en', theme, shop: 'false' };
const top = page => page.evaluate(() => window.__stack.top());
try {
  // The browser's own share sheet taken away: the link is copied (or shown), as on a computer without one.
  const page = await waitForMap(browser, hash);
  await page.evaluateOnNewDocument(() => { Object.defineProperty(Navigator.prototype, 'share', { value: undefined, configurable: true }); });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await until(page, () => (window.__trains?.count ?? 0) > 0 && Boolean(window.__stack?.top()), 30000);
  await sleep(2500);

  if (part('trips')) {
  // ---- 1. My trains: a trip made in the sheet ----
  // (Saved is the chip Sparade's card since the start chips, 2026-11-25; on Home until then)
  await openChip(page, 'saved');
  await until(page, () => Boolean(document.querySelector('[data-go="newtrip"]')));
  // Sparade ("Mine" until 2026-11-23): small headings for what it holds, a heading only when it has something;
  // "New trip" under Trips
  const saved = () => page.evaluate(() => {
    const home = document.querySelector('.pg[data-key="saved"]');
    return { lab: [...home.querySelectorAll('h4.lab')].map(h => h.textContent).find(x => /saved|mine/i.test(x)) ?? null,
      heads: [...home.querySelectorAll('[data-saved]')].map(h => h.dataset.saved),
      newTrip: Boolean(home.querySelector('[data-saved="trips"] + .rows [data-go="newtrip"]')) };
  });
  const s0 = await saved();
  // (no title of its own since 2026-11-28, Max's UI review fix 6: the lit chip names it)
  ok(s0.lab === null && s0.newTrip && !s0.heads.includes('trains') && !s0.heads.includes('stations'), `Sparade's "${s0.lab}": headings ${s0.heads.join(', ')}; "New trip" under Trips: ${s0.newTrip}`);
  // (the card draws itself again each second: no reopening needed)
  await page.evaluate(() => { window.__ideas.favourites.toggle('station', 'Lu'); window.__ideas.favourites.toggle('train', '1041'); });
  await until(page, () => document.querySelectorAll('.pg[data-key="saved"] [data-saved]').length === 3, 4000);
  const s1 = await saved();
  ok(s1.heads.join(',') === 'trips,trains,stations', `a starred train and station: headings ${s1.heads.join(', ')}`);
  await page.evaluate(() => { window.__ideas.favourites.toggle('station', 'Lu'); window.__ideas.favourites.toggle('train', '1041'); });
  await until(page, () => document.querySelectorAll('.pg[data-key="saved"] [data-saved]').length === 1, 4000);
  await page.evaluate(() => document.querySelector('[data-go="newtrip"]').click());
  await until(page, () => window.__stack.top() === 'newtrip');
  // A new trip as a route (Max's pick A, 2026-11-23): From and To pills on a line; the station field is the pill itself,
  // one text field on the page (Max's note 11: "Välj station" plus a second field "Station" was confusing)
  const NT = '.pg[data-kind="newtrip"]';
  const route = () => page.evaluate(nt => ({
    stops: [...document.querySelectorAll(`${nt} .nt-stop`)].map(s => `${[...s.classList].find(c => ['from', 'via', 'to'].includes(c))}:${s.querySelector('.nt-pill b')?.textContent ?? `[${s.querySelector('.nt-q')?.placeholder}]`}`),
    inputs: document.querySelectorAll(`${nt} input`).length, add: Boolean(document.querySelector(`${nt} [data-nt="addvia"]`)),
    editing: [...document.querySelectorAll(`${nt} .nt-stop`)].findIndex(s => Boolean(s.querySelector('.nt-pill .nt-q'))) }), NT);
  const r0 = await route();
  ok(r0.stops.length === 2 && /^from:/.test(r0.stops[0]) && /^to:/.test(r0.stops[1]) && r0.inputs === 1 && r0.editing === 0 && r0.add,
    `New trip: ${r0.stops.join(' | ')}; one text field, in the From pill (${r0.inputs} fields, in pill ${r0.editing}); "Add a change" between`);
  await page.evaluate(nt => document.querySelector(`${nt} .nt-stop.to [data-nt="stop"]`)?.click(), NT);
  const r1 = await route();
  ok(r1.inputs === 1 && r1.editing === 1, `a tap on To makes that pill the search, in place (${r1.inputs} field, in pill ${r1.editing})`);
  await page.evaluate(nt => document.querySelector(`${nt} .nt-stop.from [data-nt="stop"]`)?.click(), NT);
  // The station search (Max's phone, 2026-11-23: a tall pill, and the keyboard covered its results): a pill's height,
  // and while typing with the keyboard up (the page 430 px shorter) the field and its first results are above it.
  const qh = await page.evaluate(() => Math.round(document.querySelector('.nt-pill.on')?.getBoundingClientRect().height ?? 0));
  ok(qh >= 40 && qh <= 80, `the station search is a pill's height (${qh} px)`);
  await page.evaluate(() => document.querySelector('.nt-q').focus());
  await page.setViewport({ ...PHONE, height: PHONE.height - 430 });
  await sleep(800);
  await page.type('.nt-q', 'Lund', { delay: 15 });
  await sleep(600);
  const kb = await page.evaluate(() => {
    const q = document.querySelector('.nt-q').getBoundingClientRect(), rs = [...document.querySelectorAll('.nt-res [data-pick]')].map(r => r.getBoundingClientRect().bottom);
    return { q: [Math.round(q.top), Math.round(q.bottom)], first: rs.length ? Math.round(rs[0]) : null, shown: rs.filter(y => y <= innerHeight).length, h: innerHeight };
  });
  ok(kb.q[0] >= 0 && kb.first !== null && kb.first <= kb.h && kb.shown >= 2, `typing with the keyboard up (${kb.h} px left): the field at ${kb.q.join('-')} px, ${kb.shown} results above the keyboard`);
  await shot(page, '01a-new-trip-typing');
  await page.setViewport(PHONE);
  await sleep(600);
  const pick = async (text, sig) => {
    await page.evaluate(() => { const q = document.querySelector('.nt-q'); q.value = ''; q.focus(); });
    await page.type('.nt-q', text, { delay: 15 });
    await until(page, s => Boolean(document.querySelector(`[data-pick="${s}"]`)), 3000, sig);
    await page.evaluate(s => document.querySelector(`[data-pick="${s}"]`).click(), sig);
    await sleep(200);
  };
  await pick('Lund', 'Lu');
  await pick('Malmö', 'Mc');
  await shot(page, '01-new-trip');
  await page.evaluate(() => document.querySelector('[data-nt="save"]').click());
  ok(await until(page, () => window.__stack.top() === 'trip:Lu>Mc'), 'a new trip Lund C → Malmö C, picked with the station search, opens its page');
  ok(await until(page, () => Boolean(document.querySelector('.trip-next')), 15000), 'its page shows the next train');
  const tripText = await page.evaluate(() => document.querySelector('.pg[data-key="trip:Lu>Mc"]').innerText);
  ok(/If it fails: next is \d\d:\d\d/.test(tripText), `"If it fails: next is …" (${/If it fails[^\n]*/.exec(tripText)?.[0]})`);
  const rows = await page.evaluate(() => [...document.querySelectorAll('.trip-list .bd-row')].map(r => ({ cancelled: r.classList.contains('canceled'), text: r.innerText.replace(/\n/g, ' ') })));
  ok(rows.length >= 5, `today's trains listed: ${rows.length} (${rows[0]?.text})`);
  ok(rows.some(r => r.cancelled), `a cancelled train crossed out: ${rows.find(r => r.cancelled)?.text}`);
  // The next train: its company and arrival, not again in the list under it ("More departures"); a tap opens its card
  // (Max, 2026-11-24: "Needs operator, and able to click on train to see more info"; "shows the same train again")
  const nextBox = await page.evaluate(() => { const pg = document.querySelector('.pg[data-key="trip:Lu>Mc"]'), b = pg.querySelector('button.trip-next');
    const n = b && JSON.parse(b.dataset.train)[3];
    return { text: b?.innerText.replace(/\s+/g, ' ') ?? '', n, again: [...pg.querySelectorAll('.trip-list [data-train]')].some(r => JSON.parse(r.dataset.train)[3] === n), heading: pg.querySelector('h4.lab')?.textContent };
  });
  ok(/→ Malmö C \d\d:\d\d/.test(nextBox.text) && / \S+ \S+/.test(nextBox.text.split('·')[0]) && !nextBox.again && nextBox.heading === 'More departures',
    `the next train's box: "${nextBox.text}", not again under "${nextBox.heading}" (${nextBox.again ? 'listed again' : 'once'})`);
  await page.evaluate(() => document.querySelector('.pg[data-key="trip:Lu>Mc"] button.trip-next').click());
  ok(await until(page, n => window.__stack.top().startsWith('train:') && document.querySelector('#panel .panel-head')?.textContent.includes(n), 8000, nextBox.n), `a tap on it opens train ${nextBox.n}`);
  // its card's ‹ (first on its top line) goes back to the trip (Max, 2026-11-24: "When viewing my trip and clicking a
  // train showing it's card. THAT card should have a back button")
  const up = await page.evaluate(() => { const b = document.querySelector('#panel .panel-head > .sh-up'); if (!b || !b.offsetParent) return false; b.click(); return true; });
  ok(up && await until(page, () => window.__stack.top() === 'trip:Lu>Mc', 4000), `the card's ‹ ${up ? 'tapped' : 'MISSING'}: back on ${await page.evaluate(() => window.__stack.top())}`);
  await until(page, () => window.__stack.top() === 'trip:Lu>Mc');
  // The "more below" sign names the one part hidden below ("More departures"), "More" when more than that is hidden
  // or the list is cut (Max, 2026-11-24: "C, but main should say 'mer'")
  await setLevel(page, 1);
  await sleep(900);
  const sign = await page.evaluate(() => {
    const sheet = document.getElementById('sheet'), edge = Math.min(innerHeight, sheet.getBoundingClientRect().bottom) - 4 - (innerWidth >= 600 ? sheet.querySelector('.sh-grab').offsetHeight : 0);
    const lab = document.querySelector('.pg[data-key="trip:Lu>Mc"] h4.lab');
    return { more: sheet.classList.contains('more-below'), word: document.querySelector('#sheet .sh-more .sh-word')?.textContent, labHidden: Boolean(lab) && lab.getBoundingClientRect().top >= edge };
  });
  ok(!sign.more || sign.word === (sign.labHidden ? 'More departures' : 'More'),
    `the trip at half: the "more below" sign ${sign.more ? `says "${sign.word}"` : 'not shown'} (its list's heading ${sign.labHidden ? 'hidden' : 'in sight'})`);
  // (both cases every run: room pushed in above the list so only it is hidden, then the room taken away again)
  const named = await page.evaluate(async () => {
    const pg = document.querySelector('.pg[data-key="trip:Lu>Mc"]'), lab = pg.querySelector('h4.lab');
    if (!lab) return 'no list';
    const prev = lab.previousElementSibling;
    prev.style.marginBottom = '900px';
    pg.dispatchEvent(new Event('scroll'));
    await new Promise(r => setTimeout(r, 300));
    const w = document.querySelector('#sheet .sh-more .sh-word').textContent;
    prev.style.marginBottom = '';
    pg.dispatchEvent(new Event('scroll'));
    return w;
  });
  ok(named === 'More departures', `the trip, only its list hidden: the sign says "${named}" (want More departures)`);
  await setLevel(page, 2);
  await shot(page, '02-trip');
  // No trip pill above the bar (Max, 2026-11-23: 'Remove the trip pill')
  await page.evaluate(() => window.__stack.home(0));
  await sleep(600);
  ok(await page.evaluate(() => !document.querySelector('#line [data-ln="trip"]')), 'no trip pill above the bar');
  await page.evaluate(() => window.__stack.open('trip:Lu>Mc'));
  ok(await until(page, () => window.__stack.top() === 'trip:Lu>Mc'), 'the trip opens again');

  // ---- a saved trip's Edit and Delete (Max's phone, 2026-11-23: "can't be edited or deleted") ----
  await page.evaluate(() => { window.__ideas.favourites.addTrip('Cst', 'U'); });   // (a second trip: the edited one keeps its place before it)
  const tripKeys = () => page.evaluate(() => window.__ideas.favourites.trips.map(x => x.key));
  // Edit and Delete: a pencil and a bin in the sheet's head, no star (Max, 2026-11-23: "star is not relevant here, it's
  // either edit or delete")
  ok(await until(page, () => window.__stack.top() === 'trip:Lu>Mc' && Boolean(document.querySelector('#sheet .sh-acts [data-act-id="edit"]')) &&
    Boolean(document.querySelector('#sheet .sh-acts [data-act-id="del"]')) && document.querySelector('#sheet .sh-star').hidden), 'a saved trip has a pencil and a bin, no star');
  await page.evaluate(() => document.querySelector('#sheet .sh-acts [data-act-id="edit"]').click());
  ok(await until(page, () => window.__stack.top() === 'edittrip:Lu>Mc' && /Lund C/.test(document.querySelector('.nt-stop.from .nt-pill')?.innerText ?? '') && /Malmö C/.test(document.querySelector('.nt-stop.to .nt-pill')?.innerText ?? '')),
    'Edit opens the form filled in (Lund C → Malmö C)');
  await page.evaluate(() => document.querySelector('.nt-stop.to [data-nt="stop"]')?.click());
  await until(page, () => Boolean(document.querySelector('.nt-stop.to .nt-q')));
  await pick('Hässleholm', 'Hm');
  await shot(page, '02a-edit-trip');
  await page.evaluate(() => document.querySelector('[data-nt="save"]').click());
  ok(await until(page, () => window.__stack.top() === 'trip:Lu>Hm'), `saved: its page is Lund C → Hässleholm C (${await top(page)})`);
  const afterEdit = { keys: await tripKeys(), stack: await page.evaluate(() => window.__stack.keys()) };
  ok(afterEdit.keys[0] === 'Lu>Hm' && !afterEdit.keys.includes('Lu>Mc') && !afterEdit.stack.some(k => k === 'trip:Lu>Mc' || k.startsWith('edittrip:')),
    `the edited trip took the old one's place (${afterEdit.keys.join(', ')}; pages ${afterEdit.stack.join(' > ')})`);
  // Delete: the first tap arms it, a double tap doesn't count, a second tap later deletes
  const del = () => page.evaluate(() => document.querySelector('#sheet .sh-acts [data-act-id="del"]')?.click());
  await until(page, () => window.__stack.top() === 'trip:Lu>Hm' && Boolean(document.querySelector('#sheet .sh-acts [data-act-id="del"]')));
  // (armed, the trip's name keeps its size: its words in the button squeezed the name to a letter's width; Max,
  // 2026-11-24: "Deleting a card gets weird UI. This should have been caught by your tests")
  const nameBox = () => page.evaluate(() => { const r = document.querySelector('.pg[data-key="trip:Lu>Hm"] .g-head .ttl').getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; });
  const nameBefore = await nameBox();
  await del();
  await sleep(100);
  await del();
  await sleep(200);
  const armed = await page.evaluate(() => ({ text: document.querySelector('#sheet .sh-acts [data-act-id="del"]')?.innerText ?? '', saved: Boolean(window.__ideas.favourites.trip('Lu>Hm')) }));
  ok(armed.saved && /again/i.test(armed.text), `Delete tapped twice quickly: still saved, it says "${armed.text}"`);
  const nameArmed = await nameBox();
  ok(nameArmed[0] === nameBefore[0] && nameArmed[1] === nameBefore[1], `armed, the trip's name keeps its size (${nameBefore.join('×')} → ${nameArmed.join('×')})`);
  await shot(page, '02b-delete-armed');
  await sleep(500);
  await del();
  ok(await until(page, () => !window.__ideas.favourites.trip('Lu>Hm') && window.__stack.top() !== 'trip:Lu>Hm'), `a second tap deletes it and closes its page (now ${await top(page)})`);
  await openChip(page, 'saved');
  ok(!(await page.evaluate(() => Boolean(document.querySelector('.pg[data-key="saved"] [data-go="trip:Lu>Hm"]')))), 'Saved no longer lists it');
  await page.evaluate(() => window.__ideas.favourites.removeTrip('Cst>U'));

  // ---- a trip with a change ----
  await page.evaluate(() => { window.__ideas.favourites.addTrip('Lu', 'Hb', 'Hm'); window.__stack.open('trip:Lu>Hm>Hb'); });
  ok(await until(page, () => Boolean(document.querySelector('.pg[data-key="trip:Lu>Hm>Hb"] .trip-pair, .pg[data-key="trip:Lu>Hm>Hb"] .state.empty')), 15000), 'a trip with a change (Lund C → Helsingborg C via Hässleholm) answers');
  const pairs = await page.evaluate(() => [...document.querySelectorAll('.pg[data-key="trip:Lu>Hm>Hb"] .trip-chg')].map(c => `${c.className.replace('trip-chg ', '')}: ${c.innerText}`));
  ok(pairs.length > 0, `its changes: ${pairs.slice(0, 3).join('; ')}`);
  await setLevel(page, 2);
  await shot(page, '04-trip-change');
  // a trip's page shows it on the map (Max, 2026-11-23): its stations' names, all in view, its next train lit
  const onMap = await page.evaluate(() => {
    const sigs = window.__routeSigs() ?? [], drawn = window.__drawn(), b = window.__map.getBounds();
    const inView = ['Lu', 'Hm', 'Hb'].every(s => { const st = window.__stationAt(s); return st && b.contains([st.lon, st.lat]); });
    return { sigs, drawn, inView };
  });
  ok(onMap.sigs.join(',') === 'Lu,Hm,Hb', `the trip's stations named on the map: ${onMap.sigs.join(', ')}`);
  ok(onMap.drawn.drawn < onMap.drawn.all, `only its next trains lit: ${onMap.drawn.drawn} of ${onMap.drawn.all} drawn`);
  // (the camera may still be gliding there: once the trip's trains are in, it fits again)
  const inView = onMap.inView || await until(page, () => {
    const b = window.__map.getBounds();
    return ['Lu', 'Hm', 'Hb'].every(s => { const st = window.__stationAt(s); return st && b.contains([st.lon, st.lat]); });
  }, 4000);
  ok(inView, `its stations all in view${onMap.inView ? '' : ' (after the camera settled)'}`);
  // the map's labels and "2 trains" follow (2026-11-23: they waited for a lit train to move, and the trip's stood still)
  const labels = () => page.evaluate(() => window.__map.queryRenderedFeatures({ layers: ['train-labels'] }).length);
  const labelled = await until(page, () => window.__map.queryRenderedFeatures({ layers: ['train-labels'] }).length <= window.__drawn().drawn + 1, 5000);
  ok(labelled, `the map's labels only for the lit trains (${await labels()} labels drawn)`);
  // Edit of a trip with a change, as a route (Max's pick A, 2026-11-23): From, the Change with its ×, To; at most one
  // change for now, so no "Add a change" while it has one
  await page.evaluate(() => window.__stack.open('edittrip:Lu>Hm>Hb'));
  await setLevel(page, 2);
  ok(await until(page, () => Boolean(document.querySelector('.pg[data-key="edittrip:Lu>Hm>Hb"] .nt-stop.via .nt-x'))), 'Edit of a trip with a change: the Change pill has a ×');
  const e0 = await route();
  ok(e0.stops.join(' | ') === 'from:Lund C | via:Hässleholm | to:Helsingborg C' && !e0.add, `the route: ${e0.stops.join(' | ')} (no "Add a change" with one already: ${!e0.add})`);
  // A pill dragged by its dots, with the mouse: the Change above From; it lifts, its new place dashed; after it the first
  // is From, the last To, the middle the Change
  const gripAt = i => page.evaluate((nt, i) => { const b = document.querySelector(`${nt} [data-grip="${i}"]`)?.getBoundingClientRect() ?? { x: 0, y: 0, width: 0, height: 0 }; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; }, NT, i);
  const stopH = await page.evaluate(nt => document.querySelector(`${nt} .nt-stop.from`)?.getBoundingClientRect().height ?? 60, NT);
  let g = await gripAt(1);
  await page.mouse.move(g.x, g.y);
  await page.mouse.down();
  for (let k = 1; k <= 10; k++) { await page.mouse.move(g.x, g.y - k * stopH / 8); await sleep(20); }
  const lifted = await page.evaluate(nt => ({ lifted: Boolean(document.querySelector(`${nt} .nt-stop.lifted`)), gap: Boolean(document.querySelector(`${nt} .nt-gap`)) }), NT);
  await shot(page, '04a-edit-drag');
  await page.mouse.up();
  await sleep(200);
  const e1 = await route();
  ok(lifted.lifted && lifted.gap && e1.stops.join(' | ') === 'from:Hässleholm | via:Lund C | to:Helsingborg C',
    `dragged with the mouse (lifted: ${lifted.lifted}, new place dashed: ${lifted.gap}): ${e1.stops.join(' | ')}`);
  ok(await page.evaluate(() => window.__ideas.favourites.trips.map(x => x.key).join(',')) === 'Lu>Hm>Hb' && await top(page) === 'edittrip:Lu>Hm>Hb', 'the page stayed, nothing saved before "Save trip"');
  // ... and with a finger: From back below the Change
  g = await gripAt(0);
  const finger = await page.touchscreen.touchStart(g.x, g.y);
  for (let k = 1; k <= 10; k++) { await finger.move(g.x, g.y + k * stopH / 8); await sleep(20); }
  await finger.end();
  await sleep(200);
  const e2 = await route();
  ok(e2.stops.join(' | ') === 'from:Lund C | via:Hässleholm | to:Helsingborg C' && await page.evaluate(() => window.__stack.level) === 2,
    `dragged with a finger: ${e2.stops.join(' | ')} (the sheet stayed at full)`);
  // its change taken away again (Max, 2026-11-23: an added stop couldn't be removed): the × on the Change
  await page.evaluate(() => document.querySelector('.pg[data-key="edittrip:Lu>Hm>Hb"] .nt-x')?.click());
  const noVia = await page.evaluate(() => ({ field: Boolean(document.querySelector('.pg[data-key="edittrip:Lu>Hm>Hb"] .nt-stop.via')), add: Boolean(document.querySelector('.pg[data-key="edittrip:Lu>Hm>Hb"] [data-nt="addvia"]')) }));
  ok(!noVia.field && noVia.add, `the × takes the change away ("Add a change" back: ${noVia.add})`);
  await page.evaluate(() => document.querySelector('.pg[data-key="edittrip:Lu>Hm>Hb"] [data-nt="save"]').click());
  ok(await until(page, () => window.__stack.top() === 'trip:Lu>Hb' && Boolean(window.__ideas.favourites.trip('Lu>Hb')) && !window.__ideas.favourites.trip('Lu>Hm>Hb')),
    `saved without the change: Lund C → Helsingborg C (${await top(page)})`);
  await page.evaluate(() => window.__ideas.favourites.removeTrip('Lu>Hb'));

  // ---- the first board: "Save a trip from here" and the Peek tip ----
  await openStationByName(page, 'Lund C');
  const st = await page.evaluate(() => ({ tip: document.querySelector('.st-extras .tip')?.innerText ?? '', save: Boolean(document.querySelector('.st-extras [data-go="newtrip:Lu"]')) }));
  ok(/hold a station/.test(st.tip), `the first board says once: "${st.tip}"`);
  ok(st.save, 'a board has "Save a trip from here"');
  await setLevel(page, 2);
  await page.evaluate(() => { const p = document.querySelector('.pg[data-key="station:Lu"]'); p.scrollTop = p.scrollHeight; });
  await sleep(300);
  await shot(page, '05-board');
  await page.evaluate(() => document.querySelector('.st-extras [data-go="newtrip:Lu"]').click());
  ok(await until(page, () => window.__stack.top() === 'newtrip:Lu' && /Lund C/.test(document.querySelector('.nt-stop.from .nt-pill')?.innerText ?? '')), '"Save a trip from here" starts a trip from Lund C');
  await openStationByName(page, 'Malmö C');
  ok(!(await page.evaluate(() => Boolean(document.querySelector('.st-extras .tip')))), 'the tip is not said again on the next board');

  }
  if (part('train')) {
  // ---- 2. Why are we standing? 531 at Hjärup, "Växelfel" ----
  const key531 = await openTrainByNumber(page, 531);
  ok(await until(page, () => Boolean(document.querySelector('.tr-extras .why')), 8000), '531, standing, says why');
  const why = await page.evaluate(() => document.querySelector('.tr-extras .why')?.innerText.replace(/\n/g, ' ') ?? '');
  ok(/Växelfel/.test(why), `531: "${why}"`);
  await shot(page, '06-why-531');
  // "All places" on the card, left of "Track" (Max, 2026-11-23): on, the places between stops; off again, gone
  await setLevel(page, 2);
  await sleep(1200);
  const tlRows = () => page.evaluate(() => document.querySelectorAll('#panel .tl-row').length);
  const before = await tlRows();
  await page.evaluate(() => document.querySelector('#panel .tl-places')?.click());
  await until(page, () => document.querySelector('#panel .tl-places')?.getAttribute('aria-pressed') === 'true', 4000);
  await sleep(800);
  const withAll = await tlRows();
  await page.evaluate(() => document.querySelector('#panel .tl-places')?.click());
  await sleep(800);
  ok(withAll > before && (await tlRows()) === before, `"All places" on the card: ${before} rows → ${withAll} → ${await tlRows()} off again`);
  await setLevel(page, 1);
  // at night only the 3D trains' windows glow, not the dots (Max, 2026-11-23)
  ok(!(await page.evaluate(() => Boolean(window.__map.getLayer('train-glow')))), 'no glow round the dots at night (only the 3D windows)');
  // a moving train 8+ minutes late says why it is late (Max, 2026-11-23: "don't see the reason for the delay")
  const lateOne = await page.evaluate(() => {
    const c = (window.__last3d ?? []).find(x => (x.v ?? 0) > 5 && !x.stale && (window.__lateness.get(x.id)?.minutes ?? 0) >= 8);
    return c ? window.__trains.get(c.id)?.number ?? null : null;
  });
  if (!lateOne) ok(false, 'a moving train 8+ min late in the replay to test "Why late?" on');
  else {
    await openTrainByNumber(page, lateOne);
    await sleep(2500);
    // (only with an answer: no line for "no reason reported", Max 2026-11-23)
    const w = await page.evaluate(() => window.__ideas.why(window.__stack.top().slice(6)));
    const shown = await page.evaluate(() => document.querySelector('.tr-extras .why')?.innerText.replace(/\n/g, ' ') ?? '');
    ok(w ? /why late\?/i.test(shown) : !shown, `${lateOne}, moving and late: ${w ? `a reason (${w.kind}), says "${shown}"` : `no reason, ${shown ? `still says "${shown}"` : 'no line'}`}`);
    await shot(page, '06b-why-late');
    await openTrainByNumber(page, 531);   // (Share below is 531's)
  }

  // ---- 3. Share (the copied-link way) ----
  // (Share beside the star in the sheet's head since 2026-11-23)
  ok(await page.evaluate(() => Boolean(document.querySelector('#panel .panel-head .sh-acts [data-act-id="share"]'))), 'Share is beside the star, in the card top line');
  await page.evaluate(() => document.querySelector('#sheet .sh-acts [data-act-id="share"]').click());
  await until(page, () => Boolean(window.__lastShare));
  await until(page, () => Boolean(document.querySelector('.tr-extras .share-note')), 3000);
  const shared = await page.evaluate(() => ({ ...window.__lastShare, note: document.querySelector('.tr-extras .share-note')?.innerText.replace(/\n/g, ' ') ?? '',
    onMap: Boolean(document.querySelector('#map .map-note:not([hidden])')) }));
  // (the page's own address and ?train= since 2026-12-05, src/share.js: /dev/ shares /dev/ links)
  const wantLink = `${new URL('./', PAGE).href}?train=531`;
  ok(shared.url === wantLink && ['copied', 'shown'].includes(shared.how) && shared.note.includes(shared.url), `Share without a share sheet: ${shared.how}, ${shared.url} (want ${wantLink}), "${shared.note}"`);
  // (Max's phone, 2026-11-23: the note over the map was hard to see beside the slider: now under Share, in the card)
  ok(!shared.onMap, 'the note is in the card, not over the map');
  await shot(page, '07-share');

  // ---- 4. Add my change: a later stop, then a train leaving there; pinned in Saved, its page a trip's ----
  // ("Add a change" only on the expanded card since 2026-11-23: not at half, there at full)
  await setLevel(page, 1);
  const atHalf = await page.evaluate(() => Boolean(document.querySelector('.tr-extras [data-go^="addchange:"]')?.offsetParent));
  await setLevel(page, 2);
  const atFull = await page.evaluate(() => Boolean(document.querySelector('.tr-extras [data-go^="addchange:"]')?.offsetParent));
  ok(!atHalf && atFull, `"Add a change" only on the expanded card (at half ${atHalf}, at full ${atFull})`);
  await page.evaluate(() => document.querySelector('.tr-extras [data-go^="addchange:"]')?.click());
  ok(await until(page, () => window.__stack.top().startsWith('addchange:')), 'Add my change opens its page');
  await until(page, () => Boolean(document.querySelector('#sheet [data-stop]')));
  const stopSig = await page.evaluate(() => { const b = document.querySelector('#sheet [data-stop]'); b.click(); return b.dataset.stop; });
  ok(await until(page, () => Boolean(document.querySelector('#sheet [data-dep]')), 10000), 'a stop picked: the trains leaving there, with the minutes to change');
  // (Max's phone, 2026-11-23: "When clicking a change, the map should show where it is")
  await sleep(2600);
  const shownStop = await page.evaluate(async (sig) => {
    const p = (await (await fetch('/stop-places.json')).json()).places?.[sig];
    if (!p) return null;
    const xy = window.__map.project(p), sheetTop = document.getElementById('sheet').getBoundingClientRect().top;
    return { x: Math.round(xy.x), y: Math.round(xy.y), in: xy.x > 0 && xy.x < innerWidth && xy.y > 0 && xy.y < sheetTop };
  }, stopSig);
  ok(shownStop === null || shownStop.in, `the change's station shown on the map above the sheet${shownStop ? ` (${shownStop.x}, ${shownStop.y})` : ' (no place known: not judged)'}`);
  await shot(page, '08-add-change');
  await page.evaluate(() => document.querySelector('#sheet [data-dep]').click());
  ok(await until(page, () => window.__stack.top().startsWith('change:') && Boolean(document.querySelector('.trip-next')), 10000), 'a train picked: the change is pinned and shown');
  const chg = await page.evaluate(() => document.querySelector('.pg[data-kind="trip"] .trip-next')?.innerText.replace(/\n/g, ' ') ?? '');
  ok(/min|lost/.test(chg), `the pinned change: "${chg}"`);
  // A pinned change is a trip (Max, 2026-11-23: "Shouldn't this be 'My trip' instead of 'mitt byte'? And all info and
  // options of that"; "it's either edit or delete"): "My trip", a pencil and a bin, no star
  const chgKey = (await top(page)).slice(7);
  const chgPage = await page.evaluate(k => ({ ttl: document.querySelector(`.pg[data-key="change:${k}"] .ttl`)?.textContent ?? '',
    acts: [...document.querySelectorAll('#sheet .sh-acts [data-act-id]')].map(b => b.dataset.actId).join(','), star: !document.querySelector('#sheet .sh-star').hidden }), chgKey);
  ok(chgPage.ttl === 'My trip' && chgPage.acts === 'edit,del' && !chgPage.star, `the change's page: "${chgPage.ttl}", buttons ${chgPage.acts || 'none'}, star: ${chgPage.star}`);
  await setLevel(page, 2);
  await shot(page, '09-pinned-change');
  await openChip(page, 'saved');
  ok(await page.evaluate(() => Boolean(document.querySelector('.pg[data-key="saved"] [data-go^="change:"]'))), 'Saved lists the pinned change');
  await page.evaluate(() => document.querySelector('.pg[data-key="saved"] .rows [data-go^="trip:"]')?.scrollIntoView({ block: 'center' }));
  await sleep(300);
  await shot(page, '10-mine');
  // Its pencil: the same two steps again from its first train; the new pair takes its place
  await page.evaluate(k => window.__stack.open(`change:${k}`), chgKey);
  await until(page, k => window.__stack.top() === `change:${k}` && Boolean(document.querySelector('#sheet .sh-acts [data-act-id="edit"]')), 5000, chgKey);
  await page.evaluate(() => document.querySelector('#sheet .sh-acts [data-act-id="edit"]')?.click());
  ok(await until(page, () => window.__stack.top().startsWith('editchange:') && Boolean(document.querySelector('#sheet [data-stop]')), 15000), `its pencil opens the change's steps again (${await top(page)})`);
  await page.evaluate(sig => document.querySelector(`#sheet [data-stop="${sig}"]`)?.click(), stopSig);
  await until(page, () => Boolean(document.querySelector('#sheet [data-dep]')), 10000);
  await page.evaluate(() => { const d = document.querySelectorAll('#sheet [data-dep]'); (d[1] ?? d[0])?.click(); });
  ok(await until(page, () => window.__stack.top().startsWith('change:') && Boolean(document.querySelector('.trip-next')), 10000), "a train picked again: back on the change's page");
  const edited = await page.evaluate(old => ({ top: window.__stack.top(), keys: window.__stack.keys(), old: Boolean(window.__ideas.favourites.change(old)),
    now: Boolean(window.__ideas.favourites.change(window.__stack.top().slice(7))) }), chgKey);
  ok(edited.now && (edited.top === `change:${chgKey}` || !edited.old) && !edited.keys.some(k => k.startsWith('editchange:')) && edited.keys.filter(k => k.startsWith('change:')).length === 1,
    `the edited change took the old one's place (${edited.top}; pages ${edited.keys.join(' > ')})`);
  // Its bin: two taps
  await page.evaluate(() => document.querySelector('#sheet .sh-acts [data-act-id="del"]')?.click());
  await sleep(600);
  await page.evaluate(() => document.querySelector('#sheet .sh-acts [data-act-id="del"]')?.click());
  ok(await until(page, k => !window.__ideas.favourites.change(k) && !window.__stack.top().startsWith('change:'), 5000, edited.top.slice(7)), `its bin, tapped twice, takes it away (now ${await top(page)}; ${await page.evaluate(() => [...document.querySelectorAll('[data-act-id="del"]')].map(b => `${b.closest('.pg')?.dataset.key ?? b.parentElement?.className}${b.closest('.pg-ghost') ? ' copy' : ''}`).join(', '))})`);

  }
  if (part('peek')) {
  // ---- 5. Peek: hold Lund C on the map ----
  await toRest(page);
  await page.evaluate(() => { window.__map.stop(); window.__map.jumpTo({ center: [13.187, 55.69], zoom: 12.5 }); });
  // (until the map has settled: a busy computer still draws it a while)
  await until(page, () => !window.__map.isMoving() && [...document.querySelectorAll('.station-name')].some(e => e.textContent === 'Lund C'), 8000);
  // (a note over the map takes a tap where it sits: 2026-11-23 Share's sat on Lund C, so the plain tap below hit it)
  await until(page, () => [...document.querySelectorAll('.map-note')].every(n => n.hidden), 8000);
  await sleep(1200);
  const at = await page.evaluate(() => {
    // its name close in (a tap there opens the board, also with trains standing on its dot), else its dot
    const name = [...document.querySelectorAll('.station-name')].find(e => e.textContent === 'Lund C');
    if (name) { const b = name.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; }
    const f = window.__map.queryRenderedFeatures({ layers: ['station-dots'] }).find(x => x.properties.sig === 'Lu');
    if (!f) return null;
    const p = window.__map.project(f.geometry.coordinates), r = document.getElementById('map').getBoundingClientRect();
    return { x: p.x + r.left, y: p.y + r.top };
  });
  ok(Boolean(at), 'Lund C on the map');
  if (at) {
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    const early = await page.evaluate(() => !document.getElementById('peek').hidden);   // (not at once: only after the hold)
    await until(page, () => Boolean(document.querySelector('#peek:not([hidden]) .pk-row, #peek:not([hidden]) .empty')), 10000);
    const peek = await page.evaluate(() => ({ shown: !document.getElementById('peek').hidden, rows: [...document.querySelectorAll('#peek .pk-row')].map(r => r.innerText.replace(/\s+/g, ' ')) }));
    ok(!early && peek.shown && peek.rows.length > 0 && peek.rows.length <= 3, `holding Lund C: its next departures (${peek.rows.join(' | ')})`);
    await shot(page, '11-peek');
    await page.mouse.up();
    await sleep(700);
    ok(await page.evaluate(() => document.getElementById('peek').hidden) && await top(page) === 'home', 'let go: the bubble is gone, nothing opened');
    await page.mouse.click(at.x, at.y);
    const opened = await until(page, () => window.__stack.top() === 'station:Lu');
    // (said when it fails: what is there, and whether the map's own tap there opens it; 2026-11-23 in a whole run it
    // did, the mouse's tap didn't)
    const seen = opened ? null : await page.evaluate(p => ({ keys: window.__stack.keys(), level: window.__stack.level, at: document.elementFromPoint(p.x, p.y)?.className,
      feats: window.__map.queryRenderedFeatures([[p.x - 12, p.y - 12], [p.x + 12, p.y + 12]]).map(f => `${f.layer.id}:${f.properties.sig ?? f.properties.id ?? ''}`).slice(0, 6) }), at);
    if (seen) { seen.mapTapOpens = await page.evaluate(async (q) => { const m = window.__map; m.fire('click', { point: { x: q.x, y: q.y }, lngLat: m.unproject([q.x, q.y]), originalEvent: new MouseEvent('click') }); await new Promise(r => setTimeout(r, 600)); return window.__stack.top(); }, at);
    }
    ok(opened, `a plain tap still opens the board${seen ? ` (${JSON.stringify(seen)})` : ''}`);
  }
  }

  if (part('seem')) {
  // ---- 6. "You seem to be on": a fake location riding a recorded train ----
  await toRest(page);
  const T0 = await page.evaluate(() => window.__now());
  const recs = readPositions(`data/positions-${CARD_HOUR}.jsonl`);
  const byTrain = new Map();
  for (const r of recs) { if (!byTrain.has(r.id)) byTrain.set(r.id, []); byTrain.get(r.id).push(r); }
  for (const l of byTrain.values()) l.sort((a, b) => a.time - b.time);
  const posAt = (list, t) => {
    const i = list.findIndex(r => r.time > t);
    if (i <= 0) return null;
    const a = list[i - 1], b = list[i];
    if (b.time - a.time > 120000) return null;
    const f = (t - a.time) / (b.time - a.time);
    return { lon: a.lon + (b.lon - a.lon) * f, lat: a.lat + (b.lat - a.lat) * f };
  };
  // A train running fast and alone for the next 4 minutes, with a public number.
  const rider = [...byTrain].map(([id, list]) => ({ id, list, run: list.filter(r => r.time >= T0 - 60000 && r.time <= T0 + 4 * 60000) }))
    .filter(x => x.run.length >= 12 && x.run.every(r => (r.speed ?? 0) >= 80) && /^\d{2,5}\//.test(x.id))
    .find(x => ![...byTrain].some(([id2, l2]) => id2 !== x.id && (() => { const p = posAt(l2, T0), q = posAt(x.list, T0); return p && q && Math.hypot(p.lon - q.lon, p.lat - q.lat) < 0.05; })()));
  ok(Boolean(rider), `a train to ride: ${rider?.id}`);
  if (rider) {
    const fixAt = async () => { const t = await page.evaluate(() => window.__now()); const p = posAt(rider.list, t); if (p) await page.setGeolocation({ latitude: p.lat, longitude: p.lon, accuracy: 20 }); return p; };
    await fixAt();
    await page.click('.maplibregl-ctrl-geolocate');
    await until(page, () => Boolean(window.__ideas.ride.watching), 5000);
    // The GPS watch stops 5 minutes after the last tap on My location (Max, 2026-12-05; v1 review r5-5: one tap kept the
    // phone's GPS on for the whole visit), the blue dot staying; a new tap starts it again. An offer's line or the ride
    // page holds it on while it lasts (below), and 5 minutes after. (pretendLastTap: the tap moved 6 minutes back.)
    const watching = () => page.evaluate(() => Boolean(window.__ideas.ride.watching));
    const sixMinutesOn = () => page.evaluate(() => window.__ideas.ride.pretendLastTap?.(6 * 60000));
    await sixMinutesOn();
    const wentOff = await until(page, () => !window.__ideas.ride.watching, 4000);
    const dot = await page.evaluate(() => Boolean(document.querySelector('.maplibregl-user-location-dot')));
    ok(wentOff && dot, `6 minutes after the tap on My location: the GPS watch ${wentOff ? 'off' : 'still on'}, the blue dot ${dot ? 'still on the map' : 'gone'}`);
    await fixAt();
    await page.click('.maplibregl-ctrl-geolocate');
    ok(await until(page, () => Boolean(window.__ideas.ride.watching), 5000), 'a new tap on My location: watching again');
    let offered = false;
    const t0 = Date.now();
    while (Date.now() - t0 < 180000) {
      await fixAt();
      if (await page.evaluate(() => window.__line.shown === 'seemon')) { offered = true; break; }
      await sleep(1000);
    }
    const seen = await page.evaluate(() => ({ offer: window.__ideas.ride.offer, text: document.getElementById('line').innerText }));
    ok(offered && seen.offer?.id === rider.id, `riding ${rider.id}: offered after ${Math.round((Date.now() - t0) / 1000)} s, "${seen.text.replace(/\n/g, ' ')}"`);
    await shot(page, '12-seem-on');
    if (offered) {
      await sixMinutesOn();
      for (let i = 0; i < 3; i++) { await sleep(1000); await fixAt(); }
      ok(await watching() && await page.evaluate(() => window.__line.shown === 'seemon'), '6 minutes after the tap, the offer showing: still watching');
      const hit = await page.evaluate(() => { const b = document.querySelector('#line .line-main').getBoundingClientRect(); return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.outerHTML.slice(0, 80); });
      await page.click('#line .line-main');
      if (await top(page) === 'home') console.log(`     (the tap hit ${hit})`);
      ok(await until(page, id => window.__stack.top() === `ride:${id}` && Boolean(document.querySelector('.ride-next, .ride .state')), 8000, rider.id), 'a tap opens the ride page');
      await until(page, () => Boolean(document.querySelector('.ride-next')), 8000);
      await fixAt();
      await sleep(1500);
      const ride = await page.evaluate(() => document.querySelector('.ride')?.innerText.replace(/\n/g, ' ') ?? '');
      ok(/next stop/i.test(ride), `the ride page: "${ride}"`);
      await shot(page, '13-ride');
      await sixMinutesOn();
      for (let i = 0; i < 3; i++) { await sleep(1000); await fixAt(); }
      ok(await watching() && await top(page) === `ride:${rider.id}`, '6 minutes after the tap, the ride page open: still watching');
      // A tunnel while riding (the night's second review, 2026-12-05, after 05ba7a6): with the ride page open and no
      // fixes for longer than the offer's keep time (2 minutes), the offer was ended, so the first fix after the tunnel
      // put "You seem to be on …" up again, over the ride page. Here: one last fix with poor accuracy (500 m, as at a
      // tunnel's mouth: the match is kept on it, src/seem-on.js), then none for 47 s (the drawing delay's 25 s and 15 s
      // more: no fix places the phone any more), the last match moved 3 minutes back (pretendOfferSeen), then fixes
      // again for 10 s: the offer is still the ridden train's and its line never shows over the ride page.
      const mouth = posAt(rider.list, await page.evaluate(() => window.__now()));
      if (mouth) await page.setGeolocation({ latitude: mouth.lat, longitude: mouth.lon, accuracy: 500 });
      await sleep(47000);
      await page.evaluate(() => window.__ideas.ride.pretendOfferSeen?.(3 * 60000));
      await sleep(3000);
      const kept = await page.evaluate(() => window.__ideas.ride.offer?.id ?? null);
      let lineOver = false, fed = 0;
      for (let i = 0; i < 10 && !lineOver; i++) { if (await fixAt()) fed++; await sleep(1000); lineOver = await page.evaluate(() => window.__line.shown === 'seemon'); }
      ok(Boolean(mouth) && fed > 0 && kept === rider.id && !lineOver && await top(page) === `ride:${rider.id}`,
        `the ride page open, no fixes for 3 minutes (a tunnel), then ${fed} fixes again: the offer ${kept === rider.id ? 'kept' : `gone (${kept})`}, its line ${lineOver ? 'put up again over the ride page' : 'not shown'} (want kept, not shown; on top: ${await top(page)})`);
      // × on the offer: not offered again
      await toRest(page);
      // (the ride page closed: 5 minutes more from then, not off at once)
      await sleep(1500);
      const afterClose = await watching();
      await sixMinutesOn();
      const offAgain = await until(page, () => !window.__ideas.ride.watching, 4000);
      ok(afterClose && offAgain, `the ride page closed: still watching (${afterClose}), and off once 5 minutes have passed (${offAgain})`);
    }
    // The fixes stop while an offer shows (a tunnel, indoors; the code review of 2026-12-05, after 9f9b678): the offer
    // still ends after its keep time (2 minutes without a matching fix), and the GPS watch goes off 5 minutes after
    // that. Before, an offer was ended only where a fix had been fed, so with no fixes its line stayed, and with it the
    // watch, for the whole visit. Here: one tap on My location at a place of its own (Lund C), no fix after it (this
    // browser's watch tells only of a changed place); an offer put up by the tools' hook (pretendOffer: the recorded
    // train's good minutes are over by now). The one fix still places the phone for the trains' drawing delay (25 s)
    // and 15 s more: waited out, 47 s (with a fix still fed, the page ended an offer before this change too). Then,
    // with no 2-minute wait: the last match moved 3 minutes back (pretendOfferSeen), and after it the tap 6 minutes back.
    await toRest(page);
    await page.setGeolocation({ latitude: 55.7068, longitude: 13.187, accuracy: 20 });
    await page.click('.maplibregl-ctrl-geolocate');
    const onAgain = await until(page, () => Boolean(window.__ideas.ride.watching), 5000);
    await page.evaluate(id => window.__ideas.ride.pretendOffer?.(id, id.split('/')[0]), rider.id);
    await sleep(47000);
    const stillUp = await page.evaluate(() => window.__line.shown === 'seemon') && await watching();
    await page.evaluate(() => window.__ideas.ride.pretendOfferSeen?.(3 * 60000));
    const lineGone = await until(page, () => window.__line.shown !== 'seemon' && !window.__ideas.ride.offer, 8000);
    const onAfter = await watching();
    await sixMinutesOn();
    const offAfter = await until(page, () => !window.__ideas.ride.watching, 4000);
    ok(onAgain && stillUp && lineGone && onAfter && offAfter, `no more fixes while an offer shows: watching after the tap (${onAgain}); 47 s on its line ${stillUp ? 'there, still watching' : 'gone or not watching'}; ${lineGone ? 'gone' : 'still there'} once its 2 minutes are out (want there, then gone); the GPS watch ${onAfter ? 'on' : 'off'} then, ${offAfter ? 'off' : 'still on'} 5 minutes later (want on, then off)`);
  }
  // ---- 6b. The ride page's next stop, by the card's rules (v1 review r5-7, 2026-12-05) ----
  // On made-up rows, the page's own rule (src/ride.js rideNext; train A → B → C, left A 12 min late): on the way to B
  // the next stop is B; standing at B (arrived, not left) it is C ("Next stop: B" before); 12 min late with no expected
  // time: the planned time plus 12, marked a guess, the card's "≈" ("0 min" at a time already past before); with an
  // expected time: that, no mark; on time: the planned time; every stop cancelled: cancelled ("Arrived" before).
  const made = await page.evaluate(async () => {
    const { rideNext } = await import('/src/ride.js');
    if (!rideNext) return { error: 'src/ride.js has no rideNext' };
    const T = Date.parse('2026-11-17T16:00:00+01:00'), M = 60000;
    const row = (station, activity, min, more = {}) => ({ station, activity, advertised: true, planned: T + min * M, estimated: null, actual: null, canceled: false, track: '', ...more });
    const trip = (arrB = {}) => ({ stops: [row('A', 'Avgang', 0, { actual: T + 12 * M }), row('B', 'Ankomst', 10, arrB), row('B', 'Avgang', 12), row('C', 'Ankomst', 30, { track: '4' })] });
    const every = fn => ({ stops: trip().stops.map(fn) });
    const say = (x) => (x.state === 'next' ? `${x.station} +${(x.at - T) / M}${x.guess ? ' guess' : ''}${x.track ? ` track ${x.track}` : ''}` : x.state);
    return { got: [rideNext(trip(), 0), rideNext(trip(), 12), rideNext(trip(), null), rideNext(trip({ estimated: T + 21 * M }), 12), rideNext(trip({ actual: T + 22 * M }), 12),
      rideNext(every(r => ({ ...r, actual: null, canceled: true })), null), rideNext(every(r => ({ ...r, actual: r.planned })), 0)].map(say).join(' | ') };
  }).catch(e => ({ error: String(e) }));
  const madeWant = 'B +10 | B +22 guess | B +22 guess | B +21 | C +42 guess track 4 | cancelled | arrived';
  ok(made.got === madeWant, `the ride page's rule on made-up stops (on time, 12 late, late by its route, expected time, standing at B, all cancelled, arrived): ${made.got ?? made.error}`);
  // On the screen: a train of the replay standing at a station now (by the recording's saved routes: an arrival
  // reported before the replay's clock, the same station's departure at least 20 s after it): its ride page names the
  // stop after, not the station it stands at. (Only trips of one internal number, on the map now.)
  const trips = new Map();
  for (const line of readFileSync(`data/routes-${CARD_HOUR}.jsonl`, 'utf8').split('\n')) {
    if (!line.includes('"Advertised":true')) continue;
    const a = JSON.parse(line);
    if (a.Deleted || !a.AdvertisedTrainIdent || !a.AdvertisedTimeAtLocation || !a.ScheduledDepartureDateTime) continue;
    const k = `${a.AdvertisedTrainIdent}|${a.ScheduledDepartureDateTime.slice(0, 10)}`;
    (trips.get(k) ?? trips.set(k, []).get(k)).push(a);
  }
  const onMap = new Map(await page.evaluate(() => window.__trains.reports().map(r => [`${r.number}|${r.date}`, r.id])));
  const standers = () => page.evaluate(() => window.__now()).then((T) => {
    const out = [];
    for (const [k, rows] of trips) {
      if (!onMap.has(k) || new Set(rows.map(a => a.OperationalTrainNumber)).size !== 1) continue;
      rows.sort((x, y) => Date.parse(x.AdvertisedTimeAtLocation) - Date.parse(y.AdvertisedTimeAtLocation) || (x.ActivityType === 'Ankomst' ? -1 : 1));
      const i = rows.findLastIndex(a => a.TimeAtLocation && Date.parse(a.TimeAtLocation) <= T), a = rows[i], d = rows[i + 1];
      if (i < 0 || a.ActivityType !== 'Ankomst' || d?.ActivityType !== 'Avgang' || d.LocationSignature !== a.LocationSignature || d.Canceled) continue;
      const after = rows.slice(i + 2).find(x => !x.Canceled && x.LocationSignature !== a.LocationSignature);
      if (after && d.TimeAtLocation && Date.parse(d.TimeAtLocation) - T > 20000) out.push({ id: onMap.get(k), number: a.AdvertisedTrainIdent, at: a.LocationSignature, after: after.LocationSignature, leaves: Date.parse(d.TimeAtLocation) });
    }
    return out.sort((x, y) => y.leaves - x.leaves);   // (the one that stands longest first)
  });
  let stood = null, tried = 0;
  for (const s of (await standers()).slice(0, 4)) {
    tried++;
    await page.evaluate(id => window.__stack.open(`ride:${id}`), s.id);
    const up = await until(page, id => window.__stack.top() === `ride:${id}` && Boolean(document.querySelector(`.pg[data-key="ride:${id}"] .ride-next`)), 8000, s.id);
    if (up) await sleep(1200);   // (the page draws itself each second)
    const shown = await page.evaluate(id => { const el = document.querySelector(`.pg[data-key="ride:${id}"] .ride-next`); return { sig: el?.dataset.sig ?? null, text: el?.innerText.replace(/\n/g, ' ') ?? '', now: window.__now() }; }, s.id);
    if (up && shown.now < s.leaves) { stood = { ...s, ...shown }; await shot(page, '13b-ride-standing'); }
    await toRest(page);
    if (stood) break;
  }
  if (stood) ok(stood.sig === stood.after, `${stood.number} standing at ${stood.at}: the ride page's next stop is ${stood.sig} (want ${stood.after}, the stop after): "${stood.text}"`);
  else console.log(`     (no train standing at a station long enough now, ${tried} tried: the ride page of a standing train not seen on the screen)`);
  }
  await page.close();

  // ---- 7. A shared link: #train=531 opens today's run and leaves the address ----
  if (part('link')) {
    const p = await waitForMap(browser, { ...hash, train: '531' });
    ok(await until(p, () => String(window.__stack.top()).startsWith('train:531/'), 20000), 'a #train=531 link opens 531');
    ok(!(await p.evaluate(() => /(^|[#&])train=531/.test(location.hash))), `the link leaves the address (now "${await p.evaluate(() => location.hash)}")`);
    // A link opened in the tab where the page is already open (v1 review r5-6 B, 2026-12-05: only the address changed,
    // nothing happened): the address changed without a reload, #train=<a running number> → that train's card, the
    // address left again. Another key changed the same way (#view) opens nothing.
    await toRest(p);
    const setHash = (key, value) => p.evaluate((key, value) => { const h = new URLSearchParams(location.hash.slice(1)); h.set(key, value); location.hash = h.toString().replace(/%2F/g, '/'); }, key, value);
    await setHash('view', '10/55.7/13.2');
    await sleep(2500);
    ok(await top(p) === 'home', `the address changed to another #view, no reload: nothing opens (on top: ${await top(p)})`);
    const other = await p.evaluate(() => { const r = window.__trains.reports().find(x => /^\d{2,5}$/.test(String(x.number)) && String(x.number) !== '531'); return r && { id: r.id, number: String(r.number) }; });
    await p.evaluate(() => { window.__loadedAt = performance.timeOrigin; });
    const entry = () => p.evaluate(() => window.navigation?.currentEntry?.index ?? null);   // (where in the tab's history the page is)
    const entryBefore = await entry();
    await setHash('train', other.number);
    const opened = await until(p, n => String(window.__stack.top()).startsWith('train:') && document.querySelector('#panel .panel-title strong')?.textContent === n, 8000, other.number);
    const after = await p.evaluate(() => ({ hash: location.hash, top: window.__stack.top(), same: window.__loadedAt === performance.timeOrigin }));
    ok(opened && after.same, `the address changed to #train=${other.number}, no reload: its card opens (on top: ${after.top})`);
    ok(!/(^|[#&])train=\d/.test(after.hash), `the link leaves the address again (now "${after.hash}")`);
    // The browser's back after such a link (the code review of 2026-12-05: the link's own history entry stayed under the
    // sheet's back guard, so after the card was closed one or two back presses did nothing before the page was left):
    // one press closes the card and the page is on the history entry it was on before the link, the same page still.
    if (entryBefore === null) console.log('note the browser\'s back after a pasted link: this browser tells no place in its history; not checked');
    else {
      await sleep(600);
      await p.evaluate(() => history.back());
      await until(p, () => window.__stack.top() === 'home', 4000);
      await sleep(600);
      const back1 = await p.evaluate(() => ({ top: window.__stack.top(), same: window.__loadedAt === performance.timeOrigin }));
      const entryAfter = await entry();
      ok(back1.top === 'home' && back1.same && entryAfter === entryBefore, `the browser's back after the pasted link: on top ${back1.top} (want home), the history entry ${entryAfter} (want ${entryBefore}, where the page was before the link: no entry of the link's left under it)`);
    }
    // A train link after the train style was changed in Settings (the night's second review, 2026-12-05). The style's
    // name in the address is "train" too (#train=toy), and a setting changed in this visit is taken out of the address
    // at every step in the tab's history (src/settings.js cleanAddress, since 891a170): the link's #train=<number> was
    // taken out with it before the page had read it, so nothing opened. Here: #train=toy put in the address, the style
    // changed in Settings (the address loses train=toy, as before), back to the map, then the address changed to
    // #train=<a running number>: its card opens.
    await toRest(p);
    await setHash('train', 'toy');
    await sleep(600);
    await openFromMenu(p, 'settings');
    const style = await p.evaluate(() => { const b = document.querySelector('#settings .seg[data-key="trainStyle"] button[aria-pressed="false"]'); b?.click(); return b?.dataset.v ?? null; });
    await sleep(600);
    const styled = await p.evaluate(v => ({ set: document.querySelector(`#settings .seg[data-key="trainStyle"] button[data-v="${v}"]`)?.getAttribute('aria-pressed') === 'true', hash: location.hash }), style);
    ok(styled.set && !/(^|[#&])train=/.test(styled.hash), `the train style changed in Settings (to ${style}: ${styled.set}) with #train=toy in the address: the style leaves the address (now "${styled.hash}")`);
    await toRest(p);
    await setHash('train', other.number);
    const opened2 = await until(p, n => String(window.__stack.top()).startsWith('train:') && document.querySelector('#panel .panel-title strong')?.textContent === n, 8000, other.number);
    const after2 = await p.evaluate(() => ({ hash: location.hash, top: window.__stack.top() }));
    ok(opened2 && !/(^|[#&])train=\d/.test(after2.hash), `after that change of the train style, the address changed to #train=${other.number}, no reload: its card opens (on top: ${after2.top}), the link out of the address (now "${after2.hash}")`);
    // The browser's Forward after a link pasted over an open card (the night's second review, 2026-12-05, Max: "fix"):
    // the link's history entry stayed above as a forward entry, and Forward was taken for a back press: the card closed
    // and the link opened it again. Now: Forward changes nothing (the card stays, the address never has #train= again),
    // and one back press after it still closes the card (no dead press), the same page all along.
    if (opened2) {
      await sleep(800);
      await setHash('train', other.number);   // (the same train, its card open: the case a back press could go dead in)
      await sleep(2000);
      await p.evaluate(() => {
        window.__seen = { tops: [window.__stack.top()], link: false };
        window.__seenT = setInterval(() => { const t = window.__stack.top(); if (window.__seen.tops.at(-1) !== t) window.__seen.tops.push(t); if (/(^|[#&])train=\d/.test(location.hash)) window.__seen.link = true; }, 15);
      });
      await Promise.race([p.goForward().catch(() => null), sleep(3000)]);
      await sleep(2500);
      const fwd = await p.evaluate(() => { clearInterval(window.__seenT); return { ...window.__seen, top: window.__stack.top(), hash: location.hash, same: window.__loadedAt === performance.timeOrigin }; });
      ok(fwd.tops.length === 1 && fwd.top === after2.top && !fwd.link && fwd.same,
        `the browser's Forward after a link pasted over its open card: on top ${fwd.tops.join(' → ')} (want ${after2.top} all the time), the address ${fwd.link ? 'had #train= again' : 'never had #train='}, ${fwd.same ? 'the same page' : 'the page was left or reloaded'}`);
      await p.evaluate(() => history.back());
      await sleep(1500);
      const back2 = await p.evaluate(() => ({ top: window.__stack.top(), same: window.__loadedAt === performance.timeOrigin }));
      ok(back2.top !== after2.top && back2.same, `one back press after that Forward: the card closes (on top ${back2.top}), the same page (${back2.same})`);
    }
    if (p.errors.length) ok(false, `page errors: ${p.errors.join(' | ')}`);
    await p.close();

    // A ?train= link (the kind Share makes since 2026-12-05, src/share.js; Max's iPhone: a #train= link opened a second
    // time in the messenger's own browser showed the plain map, and a chat's card dropped the # part): it opens 531 and
    // stays in the address while the card is open, so the page loaded again from its address (a reload: what the iPhone
    // messenger's browser seems to do when the link is opened a second time; Max, 2026-12-05, the ?train= links taken out
    // of the address at once still showed the map there) opens 531 again; the card closed, the address loses it; the same
    // link opened again in that tab loads the page anew and opens 531.
    // (The card's own address, og:url, is not in the built page: tools/build-public.mjs; seen on /dev's page.)
    const q = await openMap(browser, { ...hash });
    const link = address({ ...hash }).replace('#', '?train=531#');
    const at = () => q.evaluate(() => ({ search: location.search, hash: location.hash, fresh: window.__loadedAt === undefined }));
    const mark = () => q.evaluate(() => { window.__loadedAt = performance.timeOrigin; }).catch(() => {});
    const card531 = () => until(q, () => String(window.__stack?.top()).startsWith('train:531/'), 30000);
    for (const time of ['first', 'second']) {
      await mark();
      await q.goto(link, { waitUntil: 'domcontentloaded' });
      const opened = await card531();
      await sleep(2500);
      const a = await at();
      ok(opened && a.fresh && /train=531/.test(a.search), `a ?train=531 link, opened the ${time} time in the tab: 531 opens (${opened}), the page loaded anew (${a.fresh}), the link stays in the address while the card is open (now "${a.search}${a.hash}")`);
      if (time === 'first') {
        await mark();
        await q.reload({ waitUntil: 'domcontentloaded' });
        const again = await card531(), r = await at();
        ok(again && r.fresh, `the page loaded again from its address with 531's card open: 531 opens again (${again}), loaded anew (${r.fresh})`);
      }
      await toRest(q);
      await sleep(1800);
      const c = await at();
      ok(!/(^|[?#&])train=\d/.test(c.search + c.hash), `the card closed: the link leaves the address (now "${c.search}${c.hash}")`);
    }
    if (q.errors.length) ok(false, `page errors: ${q.errors.join(' | ')}`);
    await q.close();
  }

  // ---- 8. The shop window: PAUSED since 2026-11-30 (Max: "Pause and remove from settings the 'skyltfönster läge'"; TODO
  // 94): on its side and untouched it does not start, even asked for in the address, and Settings has no row for it.
  // (Its checks before the pause: git log -S"pretendIdle" here.)
  if (part('shop')) {
    const p = await waitForMap(browser, { ...hash, shop: 'true', slider: '1', size: { ...PHONE, width: 843, height: 393 } });
    await toRest(p);
    await p.evaluate(() => window.__ideas.shop.pretendIdle());
    await sleep(4500);
    ok(await p.evaluate(() => !window.__ideas.shop.running && !document.documentElement.classList.contains('shop')), 'the shop window paused: on its side and untouched, it does not start');
    ok(!(await p.evaluate(() => Boolean(document.querySelector('#settings [data-key="shopWindow"]')))), 'no Shop window row in Settings');
    if (p.errors.length) ok(false, `page errors: ${p.errors.join(' | ')}`);
    await p.close();
  }
  if (page.errors.length) ok(false, `page errors: ${page.errors.join(' | ')}`);
} finally {
  await browser.close();
}
console.log(failed ? `ideas-check: ${failed} failed` : 'ideas-check: all good');
process.exit(failed ? 1 : 0);
