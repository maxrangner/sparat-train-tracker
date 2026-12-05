// The fetcher keeps the stops taken out of trains' plans for every day (fetcher/deleted.mjs, TODO 77): offline, no
// network. Checks:
//   1. a stop taken out and put back again (a newer row, not deleted): no longer kept (Codex, 2026-11-28);
//   2. the list saved to a file and read back: the same stops;
//   3. VR 2023 of 28 Nov loaded with Skövde taken out only in the list (as if done two days ahead, so Trafikverket no
//      longer has it): its card file carries the deleted row, the card's route from the files says Skövde is gone and
//      the times moved; the old live Skövde row (with its internal number) is marked deleted at once (the code review).
//   4. Trafikverket's nightly clean-up (a whole day four days back marked deleted at once, 68,132 rows on 2026-12-05):
//      not kept, and a burst of it larger than the list's cap leaves the stops taken out of coming days kept (until
//      2026-12-05 the cap dropped those first); a saved file's days that are over are not read back.
// (The list's clock is set to 28 Nov for 1-3: the stops of that day are not over then.)
// Run: node tools/deleted-check.mjs   exit code 1 when a check fails; 3 skipped without the recording of 28 Nov.
import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createDeleted } from '../fetcher/deleted.mjs';
import { createTimetable } from '../fetcher/timetable.mjs';
import { setTapAsker, fetchRoute } from '../src/trafikverket.js';
import { filesTapAsker } from '../src/files-source.js';
import { groupOf } from '../src/tap-files.js';

let failed = 0;
const check = (ok, what) => { if (!ok) failed++; console.log(`deleted-check ${ok ? 'ok  ' : 'FAIL'} ${what}`); };
const sk = { AdvertisedTrainIdent: '2023', LocationSignature: 'Sk', ActivityType: 'Ankomst', Advertised: true, Deleted: true,
  AdvertisedTimeAtLocation: '2026-11-28T10:05:00.000+01:00', ScheduledDepartureDateTime: '2026-11-28T00:00:00.000+01:00',
  ProductInformation: [{ Code: 'PNA065', Description: 'VR Snabbtåg' }], ModifiedTime: '2026-11-26T12:51:51.727Z' };
const ON_28 = () => Date.parse('2026-11-28T08:00:00Z');

// 4. the nightly clean-up (first: it needs no recording)
{
  const ON_5 = () => Date.parse('2026-12-05T02:38:00Z');   // (the clean-up's moment; Swedish day 5 Dec, yesterday the 4th)
  const ahead = { ...sk, ScheduledDepartureDateTime: '2026-12-07T00:00:00.000+01:00', AdvertisedTimeAtLocation: '2026-12-07T10:05:00.000+01:00' };
  const d = createDeleted({ now: ON_5 });
  d.see(ahead, 1);
  d.see({ ...sk, ScheduledDepartureDateTime: '2026-12-04T00:00:00.000+01:00', AdvertisedTimeAtLocation: '2026-12-04T23:50:00.000+01:00' }, 1);
  const before = d.size;
  // more than the cap (50,000) of 1 December's stops, as the clean-up sends them
  for (let i = 0; i < 60000; i++) {
    d.see({ ...sk, AdvertisedTrainIdent: String(10000 + Math.floor(i / 20)), LocationSignature: `X${i % 20}`,
      ScheduledDepartureDateTime: '2026-12-01T00:00:00.000+01:00', AdvertisedTimeAtLocation: '2026-12-01T12:00:00.000+01:00' }, 2);
  }
  check(before === 2 && d.size === 2 && d.forDay('2026-12-07').length === 1 && d.forDay('2026-12-04').length === 1,
    `60,000 stops of a day that is over (Trafikverket's clean-up) not kept: ${d.size} kept (want 2: a coming day's and yesterday's, the night trains)`);
  const dir = mkdtempSync(`${tmpdir()}/sparat-deleted-`), file = `${dir}/deleted.json`;
  const early = createDeleted({ file, now: ON_28 });
  early.see(sk, 1); early.see(ahead, 1); early.save(true);
  const later = createDeleted({ file, now: ON_5 });
  check(later.size === 1 && later.forDay('2026-12-07').length === 1, `a saved list read back a week later: its days that are over not read (${later.size} kept, want 1)`);
  rmSync(dir, { recursive: true, force: true });
}

// 1. put back
{
  const d = createDeleted({ now: ON_28 });
  d.see(sk, 1);
  const kept = d.size;
  d.see({ ...sk, Deleted: false }, 2);
  check(kept === 1 && d.size === 0, `a stop put back is no longer kept (kept ${kept}, then ${d.size})`);
  d.see(sk, 3); d.see({ ...sk, Deleted: false }, 2);
  check(d.size === 1, 'an older "put back" does not undo a newer deletion');
}
// 2. to a file and back
{
  const dir = mkdtempSync(`${tmpdir()}/sparat-deleted-`), file = `${dir}/deleted.json`;
  const d = createDeleted({ file, now: ON_28 });
  d.see(sk, 1); d.see({ ...sk, ActivityType: 'Avgang' }, 1);
  const saved = d.save(true), back = createDeleted({ file, now: ON_28 });
  check(saved && back.size === 2 && back.forDay('2026-11-28').length === 2, `saved and read back: ${back.size} stops`);
  back.expire('2026-11-29');
  check(back.size === 0, 'a day before yesterday is over: its stops go');
  rmSync(dir, { recursive: true, force: true });
}
// 3. VR 2023 from the files
const routes = 'data/routes-2026-11-28T08-16-23-004Z.jsonl';
if (!existsSync(routes)) console.log('deleted-check: 3 skipped (no recording of 28 Nov)');
else {
  const live = readFileSync(routes, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(a => a.AdvertisedTrainIdent === '2023' && !a.Deleted);
  // the old plan's rows Trafikverket deleted (their internal numbers as recorded), and Skövde's old live row
  const old = [['23007', 'K', 'Avgang', '08:52'], ['2023', 'Hrc', 'Ankomst', '10:36'], ['2023', 'A', 'Ankomst', '10:54']].map(([op, sig, act, hm]) => ({
    ...sk, OperationalTrainNumber: op, LocationSignature: sig, ActivityType: act, AdvertisedTimeAtLocation: `2026-11-28T${hm}:00.000+01:00` }));
  const oldSk = { ...sk, OperationalTrainNumber: '2023', Deleted: false, ModifiedTime: '2026-11-15T05:27:00.000Z' };
  const tt = createTimetable({ log: () => {}, deleted: createDeleted({ now: ON_28 }), seed: { days: ['2026-11-28'], rows: [...live, oldSk], deleted: [sk, ...old] } });
  const T = Date.parse('2026-11-28T08:17:00Z'), card = { v: 1, ...tt.card(groupOf('2023'), T) };
  const rows = card.r.filter(r => r[1] === '2023');
  check(rows.some(r => r[3] === 'Sk' && (r[5] & 4)) && !rows.some(r => r[3] === 'Sk' && !(r[5] & 4)), 'the card file carries Skövde as deleted, and no live Skövde');
  setTapAsker(filesTapAsker(async kind => (kind === card.kind ? card : null), () => T));
  const route = await fetchRoute('23007', '2026-11-28', '2023');
  check(route.changed?.gone.some(g => g.sig === 'Sk') && route.changed.retimed, `the card's route from the files: Skövde gone, times moved (${JSON.stringify(route.changed?.gone)}, retimed ${route.changed?.retimed})`);
  check(!route.stops.some(s => s.station === 'Sk'), 'Skövde is not among its stops');
  tt.stop();
}
console.log(failed ? `deleted-check: ${failed} failed` : 'deleted-check ok');
process.exit(failed ? 1 : 0);
