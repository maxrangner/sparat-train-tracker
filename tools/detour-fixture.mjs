// A short replay of the two detoured VR trains of 2026-11-28 (TODO 77; tools/film.mjs's scenes 'way not known ...'):
// 2021 and 2023 Stockholm C -> Alingsås ran via Nässjö and Falköping instead of Skövde. Trafikverket marked their usual
// rows Deleted the day before and listed Nässjö and Falköping only from 09:39; here their routes stand as at 09:17
// (Nässjö and Falköping not yet listed), with the deleted rows. Only these two trains, 09:16-09:30.
// The deleted rows are the recording's (data/timetable-<REC>.jsonl asked them with includedeletedobjects); it asked
// without AdvertisedTrainIdent, and Skövde's rows had no internal number either: the number is put back here. Asked whole
// from Trafikverket the same afternoon, 2023's Skövde rows carried AdvertisedTrainIdent 2023 (the second review's
// scratch log); 2021's (09:08) are taken to carry 2021 alike.
//   node tools/detour-fixture.mjs   (writes data/{positions,timetable,routes}-<the recording>-detour.jsonl, small; the
//   name is no whole recording's, so the tools that list recordings leave it out: tools/lib/records.mjs isRecording)
import { readFileSync, writeFileSync, createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

const REC = '2026-11-28T08-16-23-004Z', OUT = `${REC}-detour`;
const END = Date.parse('2026-11-28T08:30:00Z');   // (09:30 Swedish time)
const AT = Date.parse('2026-11-28T08:17:20Z');    // the routes as at 09:17 (no actual time after it)
const TRAINS = new Set(['2021', '23001', '23002', '23011', '2023', '23007', '23006']);
// Rows Trafikverket added later in the morning (09:39-09:57 Swedish time): left out
const ADDED = new Set(['23001|N|Avgang', '23002|F|Ankomst', '23011|F|Avgang', '23007|N|Ankomst', '23006|N|Avgang', '23006|F|Ankomst', '2023|F|Avgang']);
// The deleted rows that are these trips' (by internal number and planned time; the Skövde rows by time alone)
const DELETED = { '2021': ['|Sk|09:08', '23011|A|09:54'], '2023': ['|Sk|10:05', '23007|K|08:52', '2023|Hrc|10:36', '2023|A|10:54'] };

async function lines(kind, keep) {
  const out = [];
  for await (const l of createInterface({ input: createReadStream(`data/${kind}-${REC}.jsonl`) })) {
    if (!l) continue;
    const a = JSON.parse(l);
    if (Date.parse(a.got) > END) break;
    if (keep(a)) out.push(l);
  }
  return out;
}
const pos = await lines('positions', p => TRAINS.has(p.Train?.OperationalTrainNumber));
const tt = await lines('timetable', a => TRAINS.has(a.OperationalTrainNumber) && !a.Deleted);
const deleted = [];
for (const l of readFileSync(`data/timetable-${REC}.jsonl`, 'utf8').split('\n')) {
  if (!l.includes('"Deleted":true')) continue;
  const a = JSON.parse(l), k = `${a.OperationalTrainNumber ?? ''}|${a.LocationSignature}|${a.AdvertisedTimeAtLocation?.slice(11, 16)}`;
  for (const [n, list] of Object.entries(DELETED)) if (list.includes(k)) { const { got, via, ...row } = a; deleted.push({ ...row, AdvertisedTrainIdent: n }); }
}
const routes = readFileSync(`data/routes-${REC}.jsonl`, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))
  .filter(a => ['2021', '2023'].includes(a.AdvertisedTrainIdent) && !ADDED.has(`${a.OperationalTrainNumber}|${a.LocationSignature}|${a.ActivityType}`))
  .filter(a => a.Advertised || (a.TimeAtLocation && Date.parse(a.TimeAtLocation) <= AT));
writeFileSync(`data/positions-${OUT}.jsonl`, pos.join('\n') + '\n');
writeFileSync(`data/timetable-${OUT}.jsonl`, tt.join('\n') + '\n');
writeFileSync(`data/routes-${OUT}.jsonl`, [...routes, ...deleted].map(x => JSON.stringify(x)).join('\n') + '\n');
console.log(`${OUT}: ${pos.length} positions, ${tt.length} timetable rows, ${routes.length} route rows and ${deleted.length} deleted`);
