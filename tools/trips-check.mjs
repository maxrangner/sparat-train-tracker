// My trains (src/trips.js) on the saved timetable day of 17 Nov 2026 (data/measure/day-2026-11-17.json, as Trafikverket
// answered at 15:15 that day): direct trains Lund C → Malmö C and Södertälje Syd → Stockholm C, a change at Stockholm C
// (Uppsala C → Malmö C), the next train and the one after, and changes worked out on made-up rows. Offline, seconds.
// Run: node tools/trips-check.mjs
import { readFileSync, readdirSync } from 'node:fs';
import { direct, ahead, nextTwo, withChange, change, lineOf, MIN_CHANGE_MIN, titleSpaces, pinnedRows, changePast, changeLook, when, rowTime } from '../src/trips.js';
import { trainKey, fetchStationDay, useSavedBoards, useSavedRoutes } from '../src/trafikverket.js';
import { swedishDay, hhmm, setClock } from '../src/clock.js';

let failed = 0;
const ok = (good, what) => { console.log(`${good ? 'ok  ' : 'FAIL'} ${what}`); if (!good) failed++; };
const raw = JSON.parse(readFileSync(new URL('../data/measure/day-2026-11-17.json', import.meta.url), 'utf8'));
const DAY = '2026-11-17';
// A station's whole day in one direction, as fetchStationDay hands it over.
const dayOf = (sig, act) => raw.filter(a => a.LocationSignature === sig && a.ActivityType === act && a.Advertised && !a.Deleted
  && a.ScheduledDepartureDateTime && swedishDay(Date.parse(a.AdvertisedTimeAtLocation)) === DAY).map(a => ({
  key: trainKey(a.OperationalTrainNumber, a.ScheduledDepartureDateTime), operational: a.OperationalTrainNumber, date: a.ScheduledDepartureDateTime.slice(0, 10),
  number: a.AdvertisedTrainIdent, planned: Date.parse(a.AdvertisedTimeAtLocation),
  estimated: a.EstimatedTimeAtLocation ? Date.parse(a.EstimatedTimeAtLocation) : null, actual: a.TimeAtLocation ? Date.parse(a.TimeAtLocation) : null,
  track: a.TrackAtLocation ?? '', canceled: a.Canceled === true, product: a.ProductInformation?.[0]?.Description ?? null,
  to: a.ToLocation?.[0]?.LocationName ?? null })).sort((x, y) => x.planned - y.planned);
const NOW = Date.parse('2026-11-17T15:00:00+01:00');

const luMc = direct(dayOf('Lu', 'Avgang'), dayOf('Mc', 'Ankomst'));
ok(luMc.length > 100, `Lund C → Malmö C: ${luMc.length} direct trains today`);
// (531's departure row at Lund C is missing from this saved day, only its arrival is there: it is checked whole.)
ok(direct(dayOf('Cst', 'Avgang'), dayOf('Mc', 'Ankomst')).some(x => x.number === '531'), 'train 531 is a direct train Stockholm C → Malmö C');
ok(luMc.every((x, i) => x.arr.planned > x.dep.planned && (!i || luMc[i - 1].dep.planned <= x.dep.planned)), 'each arrives after it leaves; sorted by departure');
const still = ahead(luMc, NOW);
ok(still.every(x => !x.dep.actual) && still.length < luMc.length, `at 15:00: ${still.length} still to take, none already left`);
const { next, after } = nextTwo(luMc, NOW);
ok(next && after && next.dep.planned <= after.dep.planned && !next.canceled && !after.canceled,
  `next ${next?.number} at ${next && hhmm(next.dep.planned)} track ${next?.dep.track}, then ${after?.number} at ${after && hhmm(after.dep.planned)}`);
const line = lineOf(luMc, NOW);
ok(line && line.number === next.number && line.track === (next.dep.track || null), `the line above the bar: ${line?.number} ${line && hhmm(line.dep.planned)} track ${line?.track} +${line?.late}`);

const sööCst = direct(dayOf('Söö', 'Avgang'), dayOf('Cst', 'Ankomst'));
ok(sööCst.length > 50, `Södertälje Syd → Stockholm C: ${sööCst.length} direct trains`);

// Uppsala C → Malmö C changing at Stockholm C.
const pairs = withChange(dayOf('U', 'Avgang'), dayOf('Cst', 'Ankomst'), dayOf('Cst', 'Avgang'), dayOf('Mc', 'Ankomst'));
const paired = pairs.filter(p => p.second);
ok(paired.length > 10, `Uppsala C → Malmö C via Stockholm C: ${paired.length} of ${pairs.length} first trains have a second`);
ok(paired.every(p => p.second.dep.planned >= p.first.arr.planned + MIN_CHANGE_MIN * 60000), `every planned change is at least ${MIN_CHANGE_MIN} minutes`);
const ex = paired.find(p => p.first.dep.planned > NOW) ?? paired[0];
console.log(`     e.g. ${ex.first.number} ${hhmm(ex.first.dep.planned)} → Cst ${hhmm(ex.first.arr.planned)} (track ${ex.change.tracks[0]}), then ${ex.second.number} ${hhmm(ex.second.dep.planned)} (track ${ex.change.tracks[1]}): ${ex.change.minutes} min`);
// A lost change names the later train that works (by expected times), never the lost one, and only when lost.
ok(pairs.every(p => !p.rescue || (p.change.lost && p.rescue.second !== p.second && !p.rescue.change.lost && !p.rescue.change.tight)),
  'a lost change offers a later train that works; a kept one offers none');
ok(pairs.every(p => p.rescue === null || p.rescue === undefined || p.change?.lost), 'no rescue without a lost change');
{
  const mk = (n, at, plannedMin, lateMin, act) => ({ number: n, date: '2026-11-17', planned: at + plannedMin * 60000, estimated: lateMin ? at + (plannedMin + lateMin) * 60000 : null,
    actual: null, track: String(n).slice(-1), canceled: false, act });
  const T0 = Date.parse('2026-11-17T12:00:00+01:00');
  // First train A 12:00 → C 12:30, 20 min late; second trains C → B at 12:40 (lost) and 12:55 (works).
  const r = withChange([mk('1', T0, 0, 20)], [mk('1', T0, 30, 20)], [mk('2', T0, 40, 0), mk('3', T0, 55, 0)], [mk('2', T0, 70, 0), mk('3', T0, 85, 0)]);
  ok(r[0].change.lost && r[0].rescue?.second.number === '3' && r[0].rescue.change.minutes === 5, `20 min late: the 12:40 is lost, take 3 at 12:55 instead (${r[0].rescue?.change.minutes} min)`);
}

// Changes on made-up rows.
const T = Date.parse('2026-11-17T10:00:00+01:00'), m = 60000;
const arr = (planned, estimated = null, extra = {}) => ({ planned, estimated, actual: null, track: '3', canceled: false, ...extra });
ok(change(arr(T, T + 5 * m), arr(T + 6 * m)).tight && !change(arr(T, T + 5 * m), arr(T + 6 * m)).lost, 'arrives 5 min late, leaves 6 min after plan: 1 minute, tight');
ok(change(arr(T, T + 8 * m), arr(T + 6 * m)).lost, 'arrives 8 min late, the second leaves at 6: lost');
ok(change(arr(T), arr(T + 10 * m, null, { canceled: true })).lost, 'the second train cancelled: lost');
ok(change(arr(T), arr(T + 10 * m)).minutes === 10 && !change(arr(T), arr(T + 10 * m)).tight, 'on time with 10 minutes: fine');

// No expected time at the change station, and the train is late now (v1 review r5-4): its lateness on the map is added
// to the planned arrival, and the answer is a guess ("≈", yellow at best), never a plain green "8 min to change".
{
  const row = (number, planned, estimated = null) => ({ key: `${number}/${DAY}`, number, date: DAY, planned, estimated, actual: null, track: '3', canceled: false });
  const lateNow = min => r => (r.number === '531' ? min : null);
  // 531 is planned in at 10:00; the train onward leaves 10:08.
  const in531 = row('531', T), on = row('77', T + 8 * m);
  const g = change(in531, on, lateNow(20));
  ok(g.guess === true && g.lost && changeLook(g) === 'lost', `20 min late now, no expected time, 8 min by the plan: a guess, and not fine (${changeLook(g)}, ${g.minutes} min)`);
  const g3 = change(in531, on, lateNow(3));
  ok(g3.guess === true && g3.minutes === 5 && !g3.lost && !g3.tight && changeLook(g3) === 'tight', `3 min late now, no expected time: about 5 min, yellow, never green (${changeLook(g3)})`);
  const e = change(row('531', T, T + 2 * m), on, lateNow(20));
  ok(e.guess === false && e.minutes === 6 && changeLook(e) === 'ok', `the same with an expected time (2 min late): as before, ${e.minutes} min, green`);
  const n = change(in531, on, lateNow(null)), plain = change(in531, on);
  ok(!n.guess && n.minutes === 8 && changeLook(n) === 'ok' && !plain.guess && plain.minutes === 8, 'a train with no known lateness: as before, 8 min');
  ok(!change(in531, on, lateNow(-2)).guess && !change({ ...in531, actual: T + m }, on, lateNow(20)).guess, 'early now, or already arrived: no guess');
  // In a trip with a change: A 09:30 → C 10:00 (531, 20 min late now, no expected times); onward from C 10:08 and 10:25.
  const r = withChange([row('531', T - 30 * m)], [in531], [on, row('79', T + 25 * m)], [row('77', T + 60 * m), row('79', T + 80 * m)], lateNow(20));
  ok(r[0].change.guess && r[0].change.lost && r[0].rescue?.second.number === '79' && r[0].rescue.change.guess && r[0].rescue.change.minutes === 5,
    `a saved trip with a change: the 10:08 is lost by the guess, take 79 at 10:25 instead (about ${r[0].rescue?.change.minutes ?? '?'} min)`);
}

// A train that calls at B twice (v1 review, Codex's point 21): at B 10:00, leaves A 10:10, at B again 10:30. Its
// arrival for the trip A → B is the first one after it leaves A.
{
  const row = (number, planned) => ({ number, date: DAY, planned, estimated: null, actual: null, track: '1', canceled: false });
  const twice = direct([row('7', T + 10 * m)], [row('7', T), row('7', T + 30 * m)]);
  ok(twice.length === 1 && twice[0].arr.planned === T + 30 * m, `B, then A, then B again: the trip is found, arriving ${twice[0] ? hhmm(twice[0].arr.planned) : 'never'}`);
  const mixed = direct([row('7', T + 10 * m)], [row('7', T + 50 * m), row('7', T + 30 * m), row('7', T)]);
  ok(mixed.length === 1 && mixed[0].arr.planned === T + 30 * m, 'three calls at B in any order: the first after leaving A');
  ok(direct([row('8', T + 10 * m)], [row('8', T)]).length === 0, 'at B only before it leaves A: no trip, as before');
}

// A trip's title (v1 review r6-6): every space a non-breaking one except those beside "→", so the title breaks only at
// an arrow; and written without a look-behind, which Safari 16.2-16.3 cannot read (the whole page then fails to load).
{
  const N = ' ';
  // The same rule spelled out letter by letter.
  const byHand = s => [...s].map((c, i, a) => (c === ' ' && a[i + 1] !== '→' && a[i - 1] !== '→' ? N : c)).join('');
  const titles = ['Lund C → Malmö C', 'Stockholm C → Upplands Väsby', 'Södertälje Syd övre → Göteborg C', 'A → B → C', 'Kil', 'Lund C →  Malmö C', 'Lund  C → Malmö', '→ Malmö C', 'Lund C →'];
  ok(titleSpaces('Lund C → Malmö C') === `Lund${N}C → Malmö${N}C`, 'a title: "Lund C → Malmö C" breaks only at its arrow');
  ok(titleSpaces('Södertälje Syd övre → Göteborg C') === `Södertälje${N}Syd${N}övre → Göteborg${N}C`, 'a name of several words stays together');
  ok(titleSpaces('A → B → C') === 'A → B → C' && titleSpaces(`Lund C → Hässleholm C → Malmö C`) === `Lund${N}C → Hässleholm${N}C → Malmö${N}C`, 'a title with a change: both arrows keep their spaces');
  ok(titles.every(s => titleSpaces(s) === byHand(s)), `${titles.length} titles: the same as the rule letter by letter`);
  const files = dir => readdirSync(dir, { withFileTypes: true }).flatMap(f => (f.isDirectory() ? files(new URL(`${f.name}/`, dir)) : /\.(js|mjs)$/.test(f.name) ? [new URL(f.name, dir)] : []));
  const behind = files(new URL('../src/', import.meta.url)).filter(f => /\(\?<[!=]/.test(readFileSync(f, 'utf8'))).map(f => f.pathname.split('/src/')[1]);
  ok(!behind.length, `no look-behind in src/ (Safari 16.2-16.3 cannot read one)${behind.length ? `: ${behind.join(', ')}` : ''}`);
}

// Over midnight (v1 review r5-3), on made-up rows handed to fetchStationDay as Trafikverket answers them: My trains
// asks a station's day with the next day's first hours (over), a pinned change the day it was pinned.
{
  const D = '2026-11-17', D1 = '2026-11-18';
  const iso = (day, hm) => `${day}T${hm}:00.000+01:00`, at = (day, hm) => Date.parse(iso(day, hm));
  const made = [];
  // A row: station, direction, train number, its run's day, the planned day and time, the real day and time (or none).
  const put = (sig, act, number, run, day, hm, real = null) => made.push({ LocationSignature: sig, ActivityType: act, Advertised: true, AdvertisedTrainIdent: number,
    OperationalTrainNumber: number, ScheduledDepartureDateTime: iso(run, '00:00'), AdvertisedTimeAtLocation: iso(day, hm), ...(real ? { TimeAtLocation: iso(...real) } : {}) });
  useSavedBoards(async (sig, act) => ({ TrainAnnouncement: made.filter(a => a.LocationSignature === sig && a.ActivityType === act) }));
  const mine = (sig, act, now, day) => fetchStationDay(sig, act, now, day ? { over: true, day } : { over: true });

  // A trip X → Y at 23:20: 801 left 23:11; 803 leaves 23:41 and arrives 00:19; 805 leaves 00:30.
  put('X', 'Avgang', '801', D, D, '23:11', [D, '23:11']); put('Y', 'Ankomst', '801', D, D, '23:49');
  put('X', 'Avgang', '803', D, D, '23:41'); put('Y', 'Ankomst', '803', D, D1, '00:19');
  put('X', 'Avgang', '805', D1, D1, '00:30'); put('Y', 'Ankomst', '805', D1, D1, '01:08');
  put('Y', 'Ankomst', '807', D1, D1, '03:30');
  let now = at(D, '23:20');
  const xy = direct(await mine('X', 'Avgang', now), await mine('Y', 'Ankomst', now));
  const last = nextTwo(xy.filter(x => !x.dep.gone), now);
  ok(xy.some(x => x.number === '803') && last.next?.number === '803' && hhmm(last.next.arr.planned) === '00:19',
    `23:20, the last train leaves 23:41 and arrives 00:19: it is the next train, not "no more trains today" (next: ${last.next?.number ?? 'none'})`);
  ok(last.after?.number === '805', `and the one after it is the 00:30 (${last.after?.number ?? 'none'})`);
  const board = await fetchStationDay('Y', 'Ankomst', now);
  ok(board.length === 1 && board.every(r => swedishDay(r.planned) === D), `a station's board and the day graph still get the day only (${board.length} row at Y)`);
  ok(!(await mine('Y', 'Ankomst', now)).some(r => r.number === '807'), 'the next day only to 03:00 (as far as the question reaches)');

  // "Add my change" at 23:30: on 901, at C 23:55; the train onward leaves 00:05.
  put('C', 'Ankomst', '901', D, D, '23:55'); put('C', 'Avgang', '903', D1, D1, '00:05');
  now = at(D, '23:30');
  const onward = (await mine('C', 'Avgang', now)).find(r => r.number === '903'), in901 = (await mine('C', 'Ankomst', now)).find(r => r.number === '901');
  const ch = onward && in901 ? change(in901, onward) : null;
  ok(ch && ch.minutes === 10 && !ch.lost && !ch.tight, `arriving 23:55, the 00:05 onward is there to pick: ${ch?.minutes ?? 'not found,'} min to change`);

  // 00:30 the night after, three pinned changes: one done yesterday morning at K (in 08:00, on 08:10), one under way
  // at M (in 23:50, on 00:45), one pinned and done after midnight at K (in 00:10, on 00:20).
  put('K', 'Ankomst', '11', D, D, '08:00', [D, '08:01']); put('K', 'Avgang', '12', D, D, '08:10', [D, '08:10']);
  put('M', 'Ankomst', '21', D, D, '23:50', [D, '23:52']); put('M', 'Avgang', '22', D1, D1, '00:45');
  put('K', 'Ankomst', '31', D1, D1, '00:10', [D1, '00:10']); put('K', 'Avgang', '32', D1, D1, '00:20', [D1, '00:21']);
  now = at(D1, '00:30');
  const pin = (day, sig, a, aRun, b, bRun) => ({ day, at: sig, a: { number: a, date: aRun }, b: { number: b, date: bRun } });
  const rowsOf = async c => pinnedRows(c, await mine(c.at, 'Ankomst', now, c.day), await mine(c.at, 'Avgang', now, c.day));
  const done = pin(D, 'K', '11', D, '12', D), under = pin(D, 'M', '21', D, '22', D1), fresh = pin(D1, 'K', '31', D1, '32', D1);
  const rDone = await rowsOf(done), rUnder = await rowsOf(under), rFresh = await rowsOf(fresh);
  ok(rDone.arr && rDone.dep && changePast(done, rDone.dep, D1, now), 'pinned yesterday, its second train left 08:10: found after midnight (not "no answer") and dropped from Saved');
  ok(rUnder.arr && rUnder.dep && !changePast(under, rUnder.dep, D1, now) && change(rUnder.arr, rUnder.dep).minutes === 53,
    `pinned yesterday, in 23:52, on 00:45: both trains found after midnight, kept, ${rUnder.arr && rUnder.dep ? change(rUnder.arr, rUnder.dep).minutes : '?'} min to change`);
  ok(rFresh.dep && !changePast(fresh, rFresh.dep, D1, now), 'pinned today and done: stays in Saved ("Change done"), as before');
  ok(!changePast(done, null, D1, now), 'a change whose second train is not known is never dropped');
  useSavedBoards(null);
}
// A trip page's train rows (the rest of v1 review r5-4, left by 6fd2e53): a train late now with no expected time got
// "≈" in the change answer only; its own row showed the planned time and no lateness, as if on time. The row now gets
// the same guessed time (src/trips.js rowTime, on whenGuess: one rule), "≈" before it, and the lateness as its tag.
{
  const row = (number, planned, extra = {}) => ({ key: `${number}/${DAY}`, number, date: DAY, planned, estimated: null, actual: null, track: '3', canceled: false, ...extra });
  const in531 = row('531', T), on = row('77', T + 8 * m);
  const g = rowTime(in531, 20);
  ok(g.guess === true && g.at === T + 20 * m && g.late === 20, `a row of a train 20 min late now, no expected time: ${hhmm(g.at)}, +${g.late}, a guess`);
  ok(Math.round((when(on) - g.at) / m) === change(in531, on, () => 20).minutes, 'the row and the change answer count from the same arrival');
  const e = rowTime(row('531', T, { estimated: T + 2 * m }), 20);
  ok(e.guess === false && e.at === T + 2 * m && e.late === 2, 'the same with an expected time (2 min late): that time, +2, no guess');
  const none = rowTime(in531, null), plain = rowTime(in531);
  ok(!none.guess && none.at === T && none.late === 0 && !plain.guess && plain.late === 0, 'no known lateness: the planned time, as before');
  ok(!rowTime(in531, -2).guess && !rowTime(row('531', T, { actual: T + m }), 20).guess && rowTime(row('531', T, { actual: T + m }), 20).late === 1, 'early now, or already there: no guess');
  const c = rowTime(row('531', T, { canceled: true }), 20);
  ok(!c.guess && c.late === 0 && c.at === T, 'a cancelled row: no guess, no lateness');

  // The pages themselves: src/my-trains.js run here with stand-ins for the page round it (nothing stored, no timers
  // run), the stations' days answered from made-up rows, the clock at 09:40. Train 531 is 20 min late on the map, 535
  // 5 min; neither has an expected time; 533 is not on the map.
  globalThis.location ??= { hash: '', search: '' };
  Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => null, setItem() {}, removeItem() {} }, configurable: true, writable: true });
  globalThis.document ??= { hidden: false, addEventListener() {}, documentElement: { dataset: {}, style: { setProperty() {} } } };
  const { createMyTrains } = await import('../src/my-trains.js');
  const { favourites } = await import('../src/favourites.js');
  const iso = t => new Date(t).toISOString(), made = [];
  const put = (sig, act, number, planned) => made.push({ LocationSignature: sig, ActivityType: act, Advertised: true, AdvertisedTrainIdent: number,
    OperationalTrainNumber: number, ScheduledDepartureDateTime: `${DAY}T00:00:00.000+01:00`, AdvertisedTimeAtLocation: iso(planned), TrackAtLocation: '3' });
  // X → Y: 531 10:00 → 10:30, 533 11:00 → 11:30, 535 12:00 → 12:30. At C: 531 arrives 10:00, 77 leaves 10:08.
  put('X', 'Avgang', '531', T); put('Y', 'Ankomst', '531', T + 30 * m);
  put('X', 'Avgang', '533', T + 60 * m); put('Y', 'Ankomst', '533', T + 90 * m);
  put('X', 'Avgang', '535', T + 120 * m); put('Y', 'Ankomst', '535', T + 150 * m);
  put('C', 'Ankomst', '531', T); put('C', 'Avgang', '77', T + 8 * m);
  useSavedBoards(async (sig, act) => ({ TrainAnnouncement: made.filter(a => a.LocationSignature === sig && a.ActivityType === act) }));
  setClock(T - 20 * m);
  const lateOnMap = { [`531/${DAY}`]: 20, [`535/${DAY}`]: 5 };
  const realTimeout = globalThis.setTimeout, realInterval = globalThis.setInterval;
  globalThis.setTimeout = () => 0; globalThis.setInterval = () => 0;
  let mt;
  try {
    mt = createMyTrains({ stack: { refreshBar() {}, top: () => '', open() {}, close() {} }, line: { clear() {} }, stationName: sig => sig, findStations: () => [],
      openTrain() {}, trainInfo: () => null, redrawHome() {}, lateOf: key => lateOnMap[key] ?? null });
  } finally { globalThis.setTimeout = realTimeout; globalThis.setInterval = realInterval; }
  // A page's html once its rows are in.
  const htmlOf = async (key) => {
    const el = { innerHTML: '', addEventListener() {}, querySelector: () => null }, page = mt.define(key);
    page.mount(el); page.show();
    for (let i = 0; i < 50 && !el.innerHTML.includes('bd-row'); i++) { await new Promise(r => realTimeout(r, 0)); page.redraw(); }
    return el.innerHTML;
  };
  const count = (text, part) => text.split(part).length - 1;
  const trip = await htmlOf('trip:X>Y');
  // (the next train, 531, is the big button: its time, where it gets to and when, its tag)
  const big = trip.slice(trip.indexOf('class="trip-next"'), trip.indexOf('trip-fails'));
  ok(big.includes('≈ 10:20') && big.includes('→ Y ≈ 10:50') && big.includes('>+20<'), 'a trip\'s page, its next train 20 min late now: "10:00 ≈ 10:20", "→ Y ≈ 10:50" and +20');
  const rows = trip.slice(trip.indexOf('trip-list')).split('<button').slice(1);
  const r533 = rows.find(x => x.includes('533')) ?? '', r535 = rows.find(x => x.includes('535')) ?? '';
  ok(r535.includes('≈ 12:05') && r535.includes('→ Y ≈ 12:35') && r535.includes('>+5<'), 'a later row, 5 min late now: "12:00 ≈ 12:05", "→ Y ≈ 12:35" and +5');
  ok(r533.includes('11:00') && r533.includes('→ Y 11:30') && !r533.includes('≈') && !r533.includes('class="tag'), 'a train not on the map: its planned times, no "≈", no tag, as before');
  const item = { key: `531@C>77/${DAY}`, day: DAY, at: 'C', a: { number: '531', operational: '531', date: DAY }, b: { number: '77', operational: '77', date: DAY } };
  favourites.addChange(item);
  const mine = await htmlOf(`change:${item.key}`), mineRows = mine.split('<button').slice(1);
  const r531 = mineRows.find(x => x.includes('531')) ?? '', r77 = mineRows.find(x => x.includes('>77 ')) ?? '';
  ok(r531.includes('≈ 10:20') && r531.includes('>+20<') && count(r77, '≈') === 0, '"My trip": the first train\'s row says "10:00 ≈ 10:20" and +20, the second train\'s row is as planned');
  favourites.removeChange(item.key);

  // How often an open page asks (the last code review, 2026-12-24, findings 3 and 10): its every() once a second for two
  // minutes on a pretend clock, the answers failing, then coming.
  const realNow = Date.now;
  const twoMinutes = async (page) => {
    page.mount({ innerHTML: '', addEventListener() {}, querySelector: () => null }); page.show();
    for (let i = 0; i < 120; i++) { for (let k = 0; k < 5; k++) await new Promise(r => setImmediate(r)); const at = Date.now() + 1000; Date.now = () => at; page.every(); }
    for (let k = 0; k < 5; k++) await new Promise(r => setImmediate(r));
  };
  const answers = fine => async () => { asks++; if (!fine) throw new Error('no answer'); return { TrainAnnouncement: made.filter(a => a.LocationSignature === 'X' && a.ActivityType === 'Avgang') }; };
  let asks = 0;
  const { createRide } = await import('../src/ride.js');
  globalThis.setInterval = () => 0;
  const ride = createRide({ map: { onLocation() {} }, stack: {}, line: { clear() {} }, drawDelay: 0, frame: () => [], info: () => ({ number: '531', operational: '531', date: DAY }),
    stationName: sig => sig, lateOf: () => null, follow() {}, unfollow() {} });
  globalThis.setInterval = realInterval;
  for (const [what, page, use, bad, good] of [
    ['a saved trip (two stations)', () => mt.define('trip:P>Q'), useSavedBoards, 20, 6],
    ['the ride page', () => ride.define(`ride:531/${DAY}`), useSavedRoutes, 20, 3]]) {
    for (const fine of [false, true]) {
      asks = 0; use(answers(fine));
      await twoMinutes(page());
      const most = fine ? good : bad;
      ok(asks > 0 && asks <= most, `${what} open for 2 minutes, the answers ${fine ? 'coming' : 'failing'}: ${asks} questions (at most ${most})`);
      const at = Date.now() + 120000; Date.now = () => at;
    }
    use(null);
  }
  Date.now = realNow;
  useSavedBoards(null);
}
console.log(failed ? `${failed} failed` : 'trips-check: all good');
process.exit(failed ? 1 : 0);
