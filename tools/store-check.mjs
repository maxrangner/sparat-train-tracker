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
async function open(file) {
  const tab = { listeners: [], page: null };
  opening = tab;
  try { tab.page = await import(`../src/${file}?open=${++loads}`); } finally { opening = null; }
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

console.log(failed ? `${failed} of ${cases} failed` : `store-check: all good (${cases} cases)`);
process.exit(failed ? 1 : 0);
