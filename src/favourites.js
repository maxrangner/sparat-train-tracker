// Favourites: starred stations (by signature) and trains (by their public number, so "my 2611" works every day).
// Remembered on this phone/browser; shown in the menu when the search field is empty.
// Since 2026-11-23 (My trains, build plan part 3) also saved trips and pinned changes:
//   trips:   [{ key, from, to, via }] (station signatures; via may be null): kept until removed, shown for today;
//   changes: [{ key, day, a: { number, operational, date }, b: { ... }, at }] ("Add my change": train a, then train b
//            at station at): one day's pair, dropped once that day is over.
const STORE = 'favourites';
// The shape's version, saved with it (since 2026-12-04, the review before version 1: what people saved on their phones
// can then change shape later without being lost). None saved: 1 (the shape above). A later shape gets V + 1 and reads
// the older ones; a page that finds a version newer than its own (an old page or app on the same phone, or /dev beside
// the site) shows none of it and never writes over it.
const V = 1;

// What is stored is checked entry by entry as it is read (the review before version 1, TODO 114; tools/store-check.mjs):
// only the top level was, so a null or anything else of the wrong shape among the changes or trips threw at every
// draw of Saved (x.day, x.key below). An entry of the wrong shape is left out and the others stay; the stored text is
// not rewritten for it, only at the next real save. The shapes: a star is a text; a trip has key, from and to as
// texts, and via as a text or none; a change has key and at as texts, day as a text or none, and its two trains a and
// b, each with a number (a text or a number) and a date as a text or none.
const isObj = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const isText = x => typeof x === 'string' && x !== '';
const isTrip = x => isObj(x) && isText(x.key) && isText(x.from) && isText(x.to) && (x.via == null || isText(x.via));
const isRun = x => isObj(x) && (isText(x.number) || Number.isFinite(x.number)) && (x.date == null || isText(x.date));
const isChange = x => isObj(x) && isText(x.key) && isText(x.at) && (x.day == null || isText(x.day)) && isRun(x.a) && isRun(x.b);

let fav = { v: V, stations: [], trains: [], trips: [], changes: [] };
let newer = false;   // saved by a newer version: left as it is
try {
  const s = JSON.parse(localStorage.getItem(STORE) ?? 'null');
  if (isObj(s) && (s.v ?? 1) > V) newer = true;
  else if (isObj(s) && Array.isArray(s.stations) && Array.isArray(s.trains)) {
    fav = { ...s, v: V, stations: s.stations.filter(isText), trains: s.trains.filter(isText),
      trips: Array.isArray(s.trips) ? s.trips.filter(isTrip) : [], changes: Array.isArray(s.changes) ? s.changes.filter(isChange) : [] };
  }
} catch { /* storage blocked or broken: none */ }

const save = () => { if (newer) return; try { localStorage.setItem(STORE, JSON.stringify(fav)); } catch { /* kept until the page closes */ } };
const listOf = kind => (kind === 'station' ? fav.stations : fav.trains);

// A trip's key: "Lu>Mc", with a change "U>Cst>Mc".
export const tripKey = (from, to, via = null) => [from, via, to].filter(Boolean).join('>');

export const favourites = {
  has: (kind, key) => listOf(kind).includes(String(key)),
  // Star or unstar; returns whether it is starred now.
  toggle(kind, key) {
    const list = listOf(kind), k = String(key), i = list.indexOf(k);
    if (i >= 0) list.splice(i, 1); else list.push(k);
    save();
    return i < 0;
  },
  get stations() { return [...fav.stations]; },
  get trains() { return [...fav.trains]; },

  // ---- My trains ----
  get trips() { return fav.trips.map(x => ({ ...x })); },
  trip: key => fav.trips.find(x => x.key === key) ?? null,
  // Save a trip (the same one again: kept once); returns its key.
  addTrip(from, to, via = null) {
    const key = tripKey(from, to, via);
    if (!fav.trips.some(x => x.key === key)) { fav.trips.push({ key, from, to, via: via || null }); save(); }
    return key;
  },
  // A trip edited (Max, 2026-11-23): the new stations take the old trip's place in the list (its key follows its
  // stations; the saved form stays { key, from, to, via }). The same trip already saved elsewhere: kept once, there.
  // Returns the new key.
  replaceTrip(oldKey, from, to, via = null) {
    const key = tripKey(from, to, via), i = fav.trips.findIndex(x => x.key === oldKey);
    if (i < 0) return this.addTrip(from, to, via);
    if (key !== oldKey && fav.trips.some(x => x.key === key)) fav.trips.splice(i, 1);
    else fav.trips[i] = { ...fav.trips[i], key, from, to, via: via || null };
    save();
    return key;
  },
  removeTrip(key) { const n = fav.trips.length; fav.trips = fav.trips.filter(x => x.key !== key); if (fav.trips.length !== n) save(); },
  // The pinned changes still running (YYYY-MM-DD, Swedish): kept while their last day (the later of the day pinned and
  // both trains' run dates) is keepFrom or later; older ones are dropped. (Until 2026-11-28 a change was dropped at
  // midnight, even from a 23:30 train to a 00:15 one, under way; Max, 2026-11-28, "Fix all" on the code review's questions (TODO 78).)
  changes(keepFrom) {
    const lastDay = x => [x.day, x.a?.date, x.b?.date].filter(Boolean).sort().at(-1);
    const keep = fav.changes.filter(x => lastDay(x) >= keepFrom);
    if (keep.length !== fav.changes.length) { fav.changes = keep; save(); }
    return keep.map(x => ({ ...x }));
  },
  change: key => fav.changes.find(x => x.key === key) ?? null,
  addChange(item) {
    if (!fav.changes.some(x => x.key === item.key)) { fav.changes.push(item); save(); }
    return item.key;
  },
  // A pinned change edited (Max, 2026-11-23: a change is a trip, "either edit or delete"): the new one takes the old
  // one's place in the list. The same change already pinned elsewhere: kept once, there. Returns the new key.
  replaceChange(oldKey, item) {
    const i = fav.changes.findIndex(x => x.key === oldKey);
    if (i < 0) return this.addChange(item);
    if (item.key !== oldKey && fav.changes.some(x => x.key === item.key)) fav.changes.splice(i, 1);
    else fav.changes[i] = item;
    save();
    return item.key;
  },
  removeChange(key) { const n = fav.changes.length; fav.changes = fav.changes.filter(x => x.key !== key); if (fav.changes.length !== n) save(); },
};
