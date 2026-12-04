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

const none = () => ({ v: V, stations: [], trains: [], trips: [], changes: [] });
let fav = none();
let newer = false;   // saved by a newer version: left as it is
// Two tabs (the review before version 1, Codex's point 18; tools/store-check.mjs): each tab saved its whole list as it
// had it in memory, so a train starred in one tab was removed by the next save in the other. Now what is stored is
// taken in again (read) right before every change, so a save holds the other tab's changes plus this one; and a tab
// is told when another has saved (the browser's storage event, at the end of this file), so its Saved and its stars
// show it the next time they are drawn. Nothing here calls anyone: the pages read the lists each time they draw.
// seen: the stored text as this page last read or wrote it (the same text again is not read again).
// unsaved: a save failed (the storage full or blocked); the page then has more than the storage, so the storage is not
// read until a save has worked: what was starred is kept until the page closes, as before.
let seen, unsaved = false;
function read() {
  if (unsaved) return;
  let text;
  try { text = localStorage.getItem(STORE); } catch { return; /* storage blocked: what the page has */ }
  if (text === seen) return;
  seen = text;
  fav = none();
  newer = false;
  try {
    const s = JSON.parse(text ?? 'null');
    if (isObj(s) && (s.v ?? 1) > V) newer = true;
    else if (isObj(s) && Array.isArray(s.stations) && Array.isArray(s.trains)) {
      fav = { ...s, v: V, stations: s.stations.filter(isText), trains: s.trains.filter(isText),
        trips: Array.isArray(s.trips) ? s.trips.filter(isTrip) : [], changes: Array.isArray(s.changes) ? s.changes.filter(isChange) : [] };
    }
  } catch { /* broken: none */ }
}
read();

function save() {
  if (newer) return;
  try { const text = JSON.stringify(fav); localStorage.setItem(STORE, text); seen = text; unsaved = false; } catch { unsaved = true; /* kept until the page closes */ }
}
const listOf = kind => (kind === 'station' ? fav.stations : fav.trains);
// A pinned change's last day: the later of the day it was pinned and its two trains' run dates.
const lastDay = x => [x.day, x.a?.date, x.b?.date].filter(Boolean).sort().at(-1);

// A trip's key: "Lu>Mc", with a change "U>Cst>Mc".
export const tripKey = (from, to, via = null) => [from, via, to].filter(Boolean).join('>');

export const favourites = {
  has: (kind, key) => listOf(kind).includes(String(key)),
  // Star or unstar; returns whether it is starred now.
  // (what the tap means is taken from what this page shows, before the stored list is read again: a train starred in
  // another tab a moment ago, not yet shown here, stays starred when its star is tapped here)
  toggle(kind, key) {
    const k = String(key), on = !listOf(kind).includes(k);
    read();
    const list = listOf(kind), i = list.indexOf(k);
    if (on === i >= 0) return on;   // (already so in what is stored)
    if (on) list.push(k); else list.splice(i, 1);
    save();
    return on;
  },
  get stations() { return [...fav.stations]; },
  get trains() { return [...fav.trains]; },

  // ---- My trains ----
  get trips() { return fav.trips.map(x => ({ ...x })); },
  trip: key => fav.trips.find(x => x.key === key) ?? null,
  // Save a trip (the same one again: kept once); returns its key.
  addTrip(from, to, via = null) {
    const key = tripKey(from, to, via);
    read();
    if (!fav.trips.some(x => x.key === key)) { fav.trips.push({ key, from, to, via: via || null }); save(); }
    return key;
  },
  // A trip edited (Max, 2026-11-23): the new stations take the old trip's place in the list (its key follows its
  // stations; the saved form stays { key, from, to, via }). The same trip already saved elsewhere: kept once, there.
  // Returns the new key.
  replaceTrip(oldKey, from, to, via = null) {
    read();
    const key = tripKey(from, to, via), i = fav.trips.findIndex(x => x.key === oldKey);
    if (i < 0) return this.addTrip(from, to, via);
    if (key !== oldKey && fav.trips.some(x => x.key === key)) fav.trips.splice(i, 1);
    else fav.trips[i] = { ...fav.trips[i], key, from, to, via: via || null };
    save();
    return key;
  },
  removeTrip(key) { read(); const n = fav.trips.length; fav.trips = fav.trips.filter(x => x.key !== key); if (fav.trips.length !== n) save(); },
  // The pinned changes still running (YYYY-MM-DD, Swedish): those whose last day (the later of the day pinned and both
  // trains' run dates) is keepFrom or later. (Until 2026-11-28 a change was dropped at midnight, even from a 23:30
  // train to a 00:15 one, under way; Max, 2026-11-28, "Fix all" on the code review's questions (TODO 78).)
  // Reading deletes nothing (the review before version 1, Codex's point 8; tools/store-check.mjs): until 2026-12-05 the
  // older ones were also taken out of what is stored here, by whatever day the caller's clock said, and a phone dated
  // days ahead lost its changes still running before the page's clock had been corrected. Forgetting them is
  // dropChanges, called only with a day that is known to have come (src/my-trains.js clean).
  changes(keepFrom) { return fav.changes.filter(x => lastDay(x) >= keepFrom).map(x => ({ ...x })); },
  // The pinned changes over before keepFrom are forgotten for good.
  dropChanges(keepFrom) {
    read();
    const keep = fav.changes.filter(x => lastDay(x) >= keepFrom);
    if (keep.length !== fav.changes.length) { fav.changes = keep; save(); }
  },
  change: key => fav.changes.find(x => x.key === key) ?? null,
  addChange(item) {
    read();
    if (!fav.changes.some(x => x.key === item.key)) { fav.changes.push(item); save(); }
    return item.key;
  },
  // A pinned change edited (Max, 2026-11-23: a change is a trip, "either edit or delete"): the new one takes the old
  // one's place in the list. The same change already pinned elsewhere: kept once, there. Returns the new key.
  replaceChange(oldKey, item) {
    read();
    const i = fav.changes.findIndex(x => x.key === oldKey);
    if (i < 0) return this.addChange(item);
    if (item.key !== oldKey && fav.changes.some(x => x.key === item.key)) fav.changes.splice(i, 1);
    else fav.changes[i] = item;
    save();
    return item.key;
  },
  removeChange(key) { read(); const n = fav.changes.length; fav.changes = fav.changes.filter(x => x.key !== key); if (fav.changes.length !== n) save(); },
};

// Another tab of this page (or /dev beside the site) saved or cleared what is stored: taken in, shown at the next draw.
if (typeof addEventListener === 'function') addEventListener('storage', (e) => { if (e.key === STORE || e.key === null) read(); });
