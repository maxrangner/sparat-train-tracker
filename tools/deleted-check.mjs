// The fetcher keeps the stops taken out of trains' plans for every day (fetcher/deleted.mjs, TODO 77): offline, no
// network. Checks:
//   1. a stop taken out and put back again (a newer row, not deleted): no longer kept (Codex, 2026-11-28);
//   2. the list saved to a file and read back: the same stops;
//   3. VR 2023 of 28 Nov loaded with Skövde taken out only in the list (as if done two days ahead, so Trafikverket no
//      longer has it): its card file carries the deleted row, the card's route from the files says Skövde is gone and
//      the times moved; the old live Skövde row (with its internal number) is marked deleted at once (the code review).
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

// 1. put back
{
  const d = createDeleted();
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
  const d = createDeleted({ file });
  d.see(sk, 1); d.see({ ...sk, ActivityType: 'Avgang' }, 1);
  const saved = d.save(true), back = createDeleted({ file });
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
  const tt = createTimetable({ log: () => {}, seed: { days: ['2026-11-28'], rows: [...live, oldSk], deleted: [sk, ...old] } });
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
