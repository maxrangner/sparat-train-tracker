// What the page keeps on a phone (the browser's localStorage): the settings (src/settings.js, the key 'settings') and
// the stars, saved trips and pinned changes (src/favourites.js, the key 'favourites'). Both files are run here in Node
// against a pretend localStorage: no browser, no network, a second or two.
// Why: what is stored outlives every version of the page, and other things write it too (an older or newer page on the
// same phone, /dev beside the site, a second tab), so the page has to read whatever it finds. Each case is a fault the
// review before version 1 (2026-12-03) found:
//   - stored text that is JSON but of the wrong shape (a number, true, a string, a list; a null or a wrong entry among
//     the stars, trips or changes) broke the page or lost every later change (TODO 114; r5's list of keys; the
//     recheck of 2026-12-04, "stored JSON of the wrong shape");
//   - a good store is read as it is and not rewritten by reading; a newer version's store is never written over
//     (the version rule of 2026-12-04, commit 4af826c).
// How: every case gets an empty pretend storage, puts a text in it and loads the file fresh (a page opened); a "tab" is
// one such loaded copy, and the pretend storage tells the other tabs of a write, as a browser does (its storage event),
// when the case says deliver().
// Run: node tools/store-check.mjs     exit code 0: all hold; 1: one failed
let failed = 0, cases = 0;
const ok = (good, what) => { cases++; console.log(`${good ? 'ok  ' : 'FAIL'} ${what}`); if (!good) failed++; };
// A case: fn answers true when it holds; a throw is a failure too, with its words.
const check = async (what, fn) => { try { ok((await fn()) === true, what); } catch (e) { ok(false, `${what} (threw: ${e.message})`); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------- the pretend browser ----------
globalThis.location = { hash: '', search: '' };   // (the settings read the address)
let world = null, opening = null, loads = 0;
// (a page listens on its window: here the tab being opened gets the listener)
globalThis.addEventListener = (type, fn) => { if (type === 'storage' && opening) opening.listeners.push(fn); };
globalThis.removeEventListener = () => {};
// A new, empty storage for a case. seed(key, text): put there before a page opens (no tab is told); text(key): what
// is stored now; deliver(): the other tabs hear of the writes so far; full(yes): every write fails from now on.
function newWorld() {
  const data = new Map(), tabs = [];
  let writer = null, waiting = [], isFull = false;
  const tell = (key) => { for (const tab of tabs) if (tab !== writer) waiting.push(() => { for (const fn of tab.listeners) fn({ key, storageArea: store }); }); };
  const store = {
    getItem: key => (data.has(key) ? data.get(key) : null),
    setItem(key, value) { if (isFull) throw new Error('the storage is full'); data.set(key, String(value)); w.writes++; tell(key); },
    removeItem(key) { data.delete(key); tell(key); },
  };
  const w = { store, tabs, writes: 0,
    seed(key, text) { if (text === null) data.delete(key); else data.set(key, text); },
    text: key => store.getItem(key),
    deliver() { const now = waiting; waiting = []; for (const fn of now) fn(); },
    full(yes) { isFull = yes; },
    // Something a tab does: its own writes are not told back to it.
    as(tab, fn) { writer = tab; try { return fn(tab.page); } finally { writer = null; } } };
  Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true, writable: true });
  world = w;
  return w;
}
// A page opened: the file loaded fresh (its own copy of everything it keeps in memory). -> { page, listeners }
// own: the file as the other page files load it (one copy for the whole run; only the first such call hears).
async function open(file, own = false) {
  const tab = { listeners: [], page: null };
  opening = tab;
  try { tab.page = await import(own ? `../src/${file}` : `../src/${file}?open=${++loads}`); } finally { opening = null; }
  world.tabs.push(tab);
  return tab;
}

// ---------- the settings ----------
{
  // Wrong shapes: read as nothing stored, and the next change is kept (seen by a page opened after it).
  for (const text of ['5', 'true', '"x"', '[1,2]', '[]', 'null', '{broken', '']) {
    await check(`settings stored as ${text === '' ? 'an empty text' : text}: the defaults, and a change is kept`, async () => {
      const w = newWorld();
      w.seed('settings', text);
      const a = (await open('settings.js')).page;
      if (a.settings.theme !== 'auto' || a.settings.toySize !== 70) return false;
      if (a.setSetting('theme', 'dark') !== true || a.setSetting('toySize', 90) !== true) return false;
      const stored = JSON.parse(w.text('settings'));
      if (stored === null || typeof stored !== 'object' || Array.isArray(stored) || stored.v !== 1) return false;
      const b = (await open('settings.js')).page;
      return b.settings.theme === 'dark' && b.settings.toySize === 90;
    });
  }
  await check('good settings are read as they are, not rewritten by reading; a change keeps the rest', async () => {
    const w = newWorld(), text = '{"v":1,"theme":"dark","toySize":90,"madeUp":"kept"}';
    w.seed('settings', text);
    const a = (await open('settings.js')).page;
    if (a.settings.theme !== 'dark' || a.settings.toySize !== 90 || w.text('settings') !== text || w.writes !== 0) return false;
    a.setSetting('cap60', true);
    return same(JSON.parse(w.text('settings')), { v: 1, theme: 'dark', toySize: 90, madeUp: 'kept', cap60: true });
  });
  await check('settings saved by a newer version: the ones known are read, its version and its own fields stay', async () => {
    const w = newWorld();
    w.seed('settings', '{"v":3,"theme":"light","later":{"a":1}}');
    const a = (await open('settings.js')).page;
    if (a.settings.theme !== 'light') return false;
    a.setSetting('theme', 'dark');
    return same(JSON.parse(w.text('settings')), { v: 3, theme: 'dark', later: { a: 1 } });
  });
  await check('settings with no storage at all (blocked): the defaults, a change is used though not kept', async () => {
    newWorld();
    Object.defineProperty(globalThis, 'localStorage', { get() { throw new Error('blocked'); }, configurable: true });
    const a = (await open('settings.js')).page;
    return a.settings.theme === 'auto' && a.setSetting('theme', 'dark') === true && a.settings.theme === 'dark';
  });
}

// ---------- the stars, trips and pinned changes ----------
const DAY = '2026-12-05';
const TRIP = { key: 'Lu>Mc', from: 'Lu', to: 'Mc', via: null }, TRIP_VIA = { key: 'U>Cst>Mc', from: 'U', to: 'Mc', via: 'Cst' };
const CHANGE = { key: `531@Hm>1042/${DAY}`, day: DAY, at: 'Hm', a: { number: '531', operational: '531', date: DAY }, b: { number: '1042', operational: '1042', date: DAY } };
const GOOD = { v: 1, stations: ['Cst', 'Lu'], trains: ['531'], trips: [TRIP, TRIP_VIA], changes: [CHANGE], madeUp: 'kept' };
// Everything a page reads of them, asked once (nothing here may throw or write).
const readAll = f => ({ stations: f.stations, trains: f.trains, trips: f.trips, changes: f.changes('2000-01-01'),
  has: [f.has('train', '531'), f.has('station', 'Cst'), f.has('train', 'none')], trip: f.trip('Lu>Mc'), noTrip: f.trip('no>such'),
  change: f.change(CHANGE.key), noChange: f.change('no such') });
{
  await check('good favourites are read as they are, and reading writes nothing', async () => {
    const w = newWorld(), text = JSON.stringify(GOOD);
    w.seed('favourites', text);
    const f = (await open('favourites.js')).page.favourites, r = readAll(f);
    return same(r.stations, GOOD.stations) && same(r.trains, GOOD.trains) && same(r.trips, GOOD.trips) && same(r.changes, GOOD.changes)
      && same(r.has, [true, true, false]) && same(r.trip, TRIP) && r.noTrip === null && same(r.change, CHANGE) && r.noChange === null
      && w.text('favourites') === text && w.writes === 0;
  });
  await check('a star added to good favourites: everything else stays, fields the page does not know too', async () => {
    const w = newWorld();
    w.seed('favourites', JSON.stringify(GOOD));
    const f = (await open('favourites.js')).page.favourites;
    if (f.toggle('train', 2611) !== true) return false;
    return same(JSON.parse(w.text('favourites')), { ...GOOD, trains: ['531', '2611'] });
  });
  // The whole of it of the wrong shape: none shown, nothing throws, and a star is kept.
  for (const text of ['5', 'true', '"x"', '[1]', 'null', '{broken', '{}', '{"stations":5,"trains":[]}', '{"stations":[],"trains":"531"}', '{"stations":null,"trains":null}']) {
    await check(`favourites stored as ${text}: none shown, a star is kept`, async () => {
      const w = newWorld();
      w.seed('favourites', text);
      const f = (await open('favourites.js')).page.favourites, r = readAll(f);
      if (r.stations.length || r.trains.length || r.trips.length || r.changes.length || w.writes !== 0) return false;
      f.toggle('station', 'Cst'); f.addTrip('Lu', 'Mc'); f.addChange(CHANGE);
      const g = (await open('favourites.js')).page.favourites;
      return same(g.stations, ['Cst']) && same(g.trips, [TRIP]) && same(g.changes(DAY), [CHANGE]) && JSON.parse(w.text('favourites')).v === 1;
    });
  }
  // One list holding entries of the wrong shape beside good ones: those are left out, the good ones stay, nothing
  // throws; the stored text is not rewritten for it, only at the next real save.
  const WRONG = [null, 5, true, 'x', [], {}, { key: 5 }];
  const lists = {
    stations: { bad: [null, 5, true, [], {}, ''], good: GOOD.stations },
    trains: { bad: [null, 531, true, [], { number: '531' }, ''], good: GOOD.trains },
    trips: { bad: [...WRONG, { key: 'A>B' }, { key: 'A>B', from: 'A' }, { key: 'A>B', from: 'A', to: 7 }, { key: 'A>B', from: 'A', to: 'B', via: 3 }], good: GOOD.trips },
    changes: { bad: [...WRONG, { key: 'k', at: 'Hm' }, { key: 'k', at: 'Hm', a: null, b: null }, { key: 'k', at: 'Hm', a: { number: '1' }, b: 'x' },
      { key: 'k', at: 5, a: { number: '1' }, b: { number: '2' } }, { key: 'k', day: 20261205, at: 'Hm', a: { number: '1' }, b: { number: '2' } }], good: GOOD.changes },
  };
  for (const [name, { bad, good }] of Object.entries(lists)) {
    await check(`${name} with ${bad.length} entries of the wrong shape among the good ones: those are left out, nothing breaks`, async () => {
      const w = newWorld();
      // (the bad ones before, between and after the good ones)
      const mixed = [...bad.slice(0, 3), good[0], ...bad.slice(3), ...good.slice(1)];
      const text = JSON.stringify({ ...GOOD, [name]: mixed });
      w.seed('favourites', text);
      const f = (await open('favourites.js')).page.favourites, r = readAll(f);
      if (!same(r.stations, GOOD.stations) || !same(r.trains, GOOD.trains) || !same(r.trips, GOOD.trips) || !same(r.changes, GOOD.changes)) return false;
      // (what the pages do with them: the same trip and change again, an edit, a removal of one not there)
      f.addTrip('Lu', 'Mc'); f.addChange(CHANGE); f.removeTrip('no>such'); f.removeChange('no such');
      if (w.text('favourites') !== text || w.writes !== 0) return false;
      f.replaceTrip('Lu>Mc', 'Lu', 'Hm');
      return same(JSON.parse(w.text('favourites')), { ...GOOD, trips: [{ key: 'Lu>Hm', from: 'Lu', to: 'Hm', via: null }, TRIP_VIA] });
    });
  }
  await check('trips or changes that are not lists: none of that kind, the stars stay', async () => {
    const w = newWorld();
    w.seed('favourites', JSON.stringify({ ...GOOD, trips: 'x', changes: { a: 1 } }));
    const f = (await open('favourites.js')).page.favourites, r = readAll(f);
    return same(r.stations, GOOD.stations) && same(r.trains, GOOD.trains) && !r.trips.length && !r.changes.length && w.writes === 0;
  });
  await check('favourites saved by a newer version: none shown, and never written over', async () => {
    const w = newWorld(), text = JSON.stringify({ ...GOOD, v: 2, trains: [{ number: '531', note: 'a later shape' }] });
    w.seed('favourites', text);
    const f = (await open('favourites.js')).page.favourites, r = readAll(f);
    if (r.stations.length || r.trains.length || r.trips.length || r.changes.length) return false;
    f.toggle('train', '99'); f.toggle('station', 'Cst'); f.addTrip('A', 'B'); f.replaceTrip('Lu>Mc', 'A', 'C'); f.removeTrip('Lu>Mc');
    f.addChange(CHANGE); f.replaceChange(CHANGE.key, { ...CHANGE, key: 'other' }); f.removeChange(CHANGE.key); f.changes('2100-01-01');
    return w.text('favourites') === text && w.writes === 0;
  });
  await check('favourites with no storage at all (blocked): a star is kept until the page closes', async () => {
    newWorld();
    Object.defineProperty(globalThis, 'localStorage', { get() { throw new Error('blocked'); }, configurable: true });
    const f = (await open('favourites.js')).page.favourites;
    f.toggle('train', '531'); f.addTrip('Lu', 'Mc');
    return f.has('train', '531') && same(f.trips, [TRIP]);
  });
}

// ---------- two tabs on one storage (the review before version 1, Codex's point 18) ----------
// Each tab saved its whole list as it had it in memory, so a star added in one tab was removed by the next save in
// the other. Now a tab takes in what is stored before it changes anything, and hears of the other's saves.
{
  const two = async (text = null) => { const w = newWorld(); if (text) w.seed('favourites', text); const a = await open('favourites.js'), b = await open('favourites.js'); return { w, a, b }; };
  const stored = w => JSON.parse(w.text('favourites'));
  await check('a star in tab 1, then another in tab 2 before it has heard of the first: both are stored', async () => {
    const { w, a, b } = await two();
    w.as(a, p => p.favourites.toggle('train', '531'));
    w.as(b, p => p.favourites.toggle('train', '2611'));
    return same(stored(w).trains, ['531', '2611']) && same(b.page.favourites.trains, ['531', '2611']);
  });
  await check('and once each tab has heard of the other, both show both stars', async () => {
    const { w, a, b } = await two();
    w.as(a, p => p.favourites.toggle('train', '531'));
    w.deliver();
    if (!same(b.page.favourites.trains, ['531']) || !b.page.favourites.has('train', '531')) return false;
    w.as(b, p => p.favourites.toggle('station', 'Cst'));
    w.deliver();
    return same(a.page.favourites.stations, ['Cst']) && same(a.page.favourites.trains, ['531']) && w.writes === 2;
  });
  await check('a trip saved in tab 1, a change pinned in tab 2, a trip edited in tab 1: all three are stored', async () => {
    const { w, a, b } = await two();
    w.as(a, p => p.favourites.addTrip('Lu', 'Mc'));
    w.as(b, p => p.favourites.addChange(CHANGE));
    w.as(a, p => p.favourites.addTrip('U', 'Mc', 'Cst'));
    w.as(b, p => p.favourites.replaceChange(CHANGE.key, { ...CHANGE, key: 'edited' }));
    w.as(a, p => p.favourites.replaceTrip('Lu>Mc', 'Lu', 'Hm'));
    const s = stored(w);
    return same(s.trips, [{ key: 'Lu>Hm', from: 'Lu', to: 'Hm', via: null }, TRIP_VIA]) && same(s.changes, [{ ...CHANGE, key: 'edited' }]);
  });
  await check('a star taken away in tab 1 is not put back by a save in tab 2; a trip and a change removed likewise', async () => {
    const { w, a, b } = await two(JSON.stringify(GOOD));
    w.as(a, (p) => { p.favourites.toggle('train', '531'); p.favourites.removeTrip('Lu>Mc'); p.favourites.removeChange(CHANGE.key); });
    w.as(b, p => p.favourites.toggle('station', 'Hm'));
    const s = stored(w);
    return same(s.trains, []) && same(s.trips, [TRIP_VIA]) && same(s.changes, []) && same(s.stations, ['Cst', 'Lu', 'Hm']) && s.madeUp === 'kept';
  });
  await check('the same star tapped in both tabs before either has heard: starred, not undone by the second tap', async () => {
    const { w, a, b } = await two();
    const first = w.as(a, p => p.favourites.toggle('train', '531')), second = w.as(b, p => p.favourites.toggle('train', '531'));
    return first === true && second === true && same(stored(w).trains, ['531']) && b.page.favourites.has('train', '531');
  });
  await check('the same star taken away in both tabs before either has heard: gone, not put back', async () => {
    const { w, a, b } = await two(JSON.stringify(GOOD));
    const first = w.as(a, p => p.favourites.toggle('train', '531')), second = w.as(b, p => p.favourites.toggle('train', '531'));
    return first === false && second === false && same(stored(w).trains, []) && !b.page.favourites.has('train', '531');
  });
  await check('a newer version saves while this tab is open: this tab then shows none and never writes over it', async () => {
    const { w, a, b } = await two(JSON.stringify(GOOD));
    const text = JSON.stringify({ ...GOOD, v: 2, trains: [{ number: '531' }] });
    w.as(b, () => w.store.setItem('favourites', text));   // (a newer page in the other tab)
    w.as(a, p => p.favourites.toggle('train', '99'));      // (before this tab has heard)
    if (w.text('favourites') !== text) return false;
    w.deliver();
    w.as(a, (p) => { p.favourites.addTrip('A', 'B'); p.favourites.removeChange(CHANGE.key); });
    return w.text('favourites') === text && a.page.favourites.stations.length === 0 && a.page.favourites.changes('2000-01-01').length === 0;
  });
  await check('the stored data cleared in another tab: this tab shows none once it has heard', async () => {
    const { w, a, b } = await two(JSON.stringify(GOOD));
    w.as(b, () => w.store.removeItem('favourites'));
    w.deliver();
    return a.page.favourites.trains.length === 0 && a.page.favourites.trips.length === 0;
  });
  await check('a storage that takes no more: the stars are kept until the page closes, and saved once it works again', async () => {
    const { w, a } = await two(JSON.stringify(GOOD));
    w.full(true);
    w.as(a, (p) => { p.favourites.toggle('train', '2611'); p.favourites.addTrip('Lu', 'Hm'); p.favourites.toggle('station', 'Hm'); });
    const f = a.page.favourites;
    if (!f.has('train', '2611') || !f.has('train', '531') || !f.trip('Lu>Hm') || !f.has('station', 'Hm') || w.text('favourites') !== JSON.stringify(GOOD)) return false;
    w.full(false);
    w.as(a, p => p.favourites.toggle('train', '99'));
    const s = stored(w);
    return same(s.trains, ['531', '2611', '99']) && s.trips.length === 3 && same(s.stations, ['Cst', 'Lu', 'Hm']);
  });
}

// ---------- pinned changes and a phone whose date is wrong (the review before version 1, Codex's point 8) ----------
// Reading the pinned changes also deleted the ones over by the page's clock, and My trains read them 3 seconds after
// the start, before the files had corrected a wrong clock: a phone dated days ahead lost changes still running. Now
// reading never deletes; My trains (src/my-trains.js, run here with stand-ins for the page around it) cleans only by a
// time an answer has shown: when the files it came from were made, or, straight from Trafikverket, its newest real time.
{
  await check('reading the pinned changes with a day far ahead shows none and deletes none', async () => {
    const w = newWorld(), text = JSON.stringify(GOOD);
    w.seed('favourites', text);
    const f = (await open('favourites.js')).page.favourites;
    return f.changes('2100-01-01').length === 0 && w.text('favourites') === text && w.writes === 0 && same(f.changes(DAY), [CHANGE]) && same(f.change(CHANGE.key), CHANGE);
  });
  await check('dropChanges forgets the changes over before a day, keeps the others, and saves', async () => {
    const w = newWorld(), old = { ...CHANGE, key: 'old', day: '2026-12-02', a: { ...CHANGE.a, date: '2026-12-02' }, b: { ...CHANGE.b, date: '2026-12-02' } };
    const night = { ...CHANGE, key: 'night', day: '2026-12-04', b: { ...CHANGE.b, date: DAY } };   // (pinned the day before, its second train runs today)
    w.seed('favourites', JSON.stringify({ ...GOOD, changes: [old, CHANGE, night] }));
    const a = await open('favourites.js'), b = await open('favourites.js');
    w.as(b, p => p.favourites.addChange({ ...CHANGE, key: 'from tab 2' }));   // (the first tab has not heard of it)
    w.as(a, p => p.favourites.dropChanges(DAY));
    return same(JSON.parse(w.text('favourites')).changes.map(x => x.key), [CHANGE.key, 'night', 'from tab 2']) && a.page.favourites.change('old') === null;
  });
  await check('dropChanges on a newer version\'s store: nothing written', async () => {
    const w = newWorld(), text = JSON.stringify({ ...GOOD, v: 2 });
    w.seed('favourites', text);
    (await open('favourites.js')).page.favourites.dropChanges('2100-01-01');
    return w.text('favourites') === text && w.writes === 0;
  });

  // My trains itself. Its own favourites file (loaded once, as on a page) is told of each case's storage as another
  // tab's save would tell it; the timers it starts are not run (the cases call its refresh themselves).
  globalThis.document = { hidden: false, addEventListener() {}, documentElement: { dataset: {}, style: { setProperty() {} } } };
  newWorld();
  const own = await open('favourites.js', true);
  const { setClock } = await import('../src/clock.js');
  const { setTapAsker } = await import('../src/trafikverket.js');
  const { createMyTrains } = await import('../src/my-trains.js');
  // answer(p) -> what the station's day question p ({ sig, act, day }) is answered with.
  const page = (stored, answer) => {
    const w = newWorld();
    w.tabs.push(own);
    w.seed('favourites', JSON.stringify(stored));
    for (const fn of own.listeners) fn({ key: 'favourites' });
    const asked = [];
    setTapAsker(async (kind, p) => { asked.push(p); return answer(p); });
    const realTimeout = globalThis.setTimeout, realInterval = globalThis.setInterval;
    globalThis.setTimeout = () => 0; globalThis.setInterval = () => 0;
    let mt;
    try {
      mt = createMyTrains({ stack: {}, line: { clear() {} }, stationName: sig => sig, findStations: () => [], openTrain() {}, trainInfo: () => null, redrawHome() {} });
    } finally { globalThis.setTimeout = realTimeout; globalThis.setInterval = realInterval; }
    const shown = key => mt.mineHtml().rows.some(row => row.includes(`data-go="change:${key}"`));
    return { w, mt, asked, shown, keys: () => JSON.parse(w.text('favourites')).changes.map(x => x.key) };
  };
  const at = (day, hm) => Date.parse(`${day}T${hm}:00+01:00`);
  const pinned = (key, day, bDay = day) => ({ key, day, at: 'Hm', a: { number: '531', operational: '531', date: day }, b: { number: '1042', operational: '1042', date: bDay } });
  const NOW = at(DAY, '12:00'), AHEAD = at('2026-12-08', '12:00');
  const fromFiles = made => () => ({ asOf: made(), TrainAnnouncement: [] });
  const noTrips = { v: 1, stations: [], trains: [], trips: [], changes: [] };

  await check('a phone dated three days ahead: the change pinned today is not shown yet, and is still stored after the first refresh', async () => {
    setClock(AHEAD);   // (the phone's own date, before the files have corrected it)
    const p = page({ ...noTrips, trips: [TRIP], changes: [pinned('mine', DAY)] }, fromFiles(() => NOW));
    if (p.shown('mine')) return false;
    await p.mt.refresh();   // (the trip's stations are asked; the files' answers were made at the real time)
    if (!p.asked.length || !same(p.keys(), ['mine'])) return false;
    await p.mt.refresh();
    return same(p.keys(), ['mine']) && p.w.writes === 0;
  });
  await check('and once the clock is corrected the change is there again, shown and stored', async () => {
    setClock(AHEAD);
    const p = page({ ...noTrips, trips: [TRIP], changes: [pinned('mine', DAY)] }, fromFiles(() => NOW));
    await p.mt.refresh();
    setClock(NOW);
    if (!p.shown('mine')) return false;
    await p.mt.refresh();
    return p.shown('mine') && same(p.keys(), ['mine']) && p.w.writes === 0;
  });
  await check('the same phone with no trip saved (nothing is asked): shown none, deleted none', async () => {
    setClock(AHEAD);
    const p = page({ ...noTrips, changes: [pinned('mine', DAY)] }, fromFiles(() => NOW));
    await p.mt.refresh();
    return !p.shown('mine') && !p.asked.length && same(p.keys(), ['mine']) && p.w.writes === 0;
  });
  await check('a right clock, a change really three days old: gone from what is stored after the first answers, today\'s kept', async () => {
    setClock(NOW);
    const p = page({ ...noTrips, trips: [TRIP], changes: [pinned('old', '2026-12-02'), pinned('mine', DAY)] }, fromFiles(() => NOW - 40000));
    if (p.shown('old') || !p.shown('mine')) return false;
    await p.mt.refresh();
    return same(p.keys(), ['mine']) && p.shown('mine') && p.w.writes === 1;
  });
  await check('answers straight from Trafikverket (the key, no files): cleaned by the newest real time among their rows', async () => {
    setClock(NOW);
    const iso = t => new Date(t).toISOString();
    const row = (number, planned, real) => ({ LocationSignature: 'Hm', ActivityType: 'Avgang', Advertised: true, AdvertisedTrainIdent: number, OperationalTrainNumber: number,
      ScheduledDepartureDateTime: iso(at(DAY, '00:00')), AdvertisedTimeAtLocation: iso(planned), ...(real ? { TimeAtLocation: iso(real) } : {}) });
    const p = page({ ...noTrips, changes: [pinned('old', '2026-12-02'), pinned('mine', DAY)] },
      () => ({ TrainAnnouncement: [row('1', at(DAY, '11:40'), at(DAY, '11:58')), row('1042', at(DAY, '12:30'), null)] }));
    await p.mt.refresh();
    return same(p.keys(), ['mine']);
  });
  await check('answers with no time to tell by (no files, no real times): nothing deleted', async () => {
    setClock(AHEAD);
    const p = page({ ...noTrips, trips: [TRIP], changes: [pinned('mine', DAY)] }, () => ({ TrainAnnouncement: [] }));
    await p.mt.refresh();
    return p.asked.length > 0 && same(p.keys(), ['mine']) && p.w.writes === 0;
  });
  await check('yesterday\'s change is kept through the night until 04:00, as before, and cleaned after', async () => {
    setClock(at(DAY, '02:00'));
    let made = at(DAY, '01:59');
    const p = page({ ...noTrips, trips: [TRIP], changes: [pinned('late', '2026-12-04'), pinned('older', '2026-12-03')] }, fromFiles(() => made));
    await p.mt.refresh();
    if (!same(p.keys(), ['late']) || !p.shown('late')) return false;
    setClock(at(DAY, '05:00')); made = at(DAY, '04:59');
    const q = page({ ...noTrips, trips: [TRIP], changes: [pinned('late', '2026-12-04'), pinned('mine', DAY)] }, fromFiles(() => made));
    await q.mt.refresh();
    return same(q.keys(), ['mine']);
  });
  setTapAsker(null);
}

console.log(failed ? `${failed} of ${cases} failed` : `store-check: all good (${cases} cases)`);
process.exit(failed ? 1 : 0);
