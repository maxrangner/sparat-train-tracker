// A short replay of one trip changing its internal number (tools/film.mjs's scene 'train number change'): VR 2021
// at Nässjö on 2026-11-28, 23001 -> 23002. Live the old number's last report and the new one's first lay 14 minutes
// apart (the train stood in Nässjö); here that wait is cut out (the new number's reports moved 11 minutes earlier),
// so the change comes about four minutes into the replay. Only this train: the others would jump at the cut.
//   node tools/handover-fixture.mjs   (writes data/{positions,timetable,routes}-<the recording>-handover.jsonl, small;
//   the name sorts before the recording's own, so the tools that take the newest recording don't take it)
import { readFileSync, writeFileSync } from 'node:fs';

const REC = '2026-11-28T08-16-23-004Z', NUMBER = '2021';
const FROM = Date.parse('2026-11-28T08:46:00Z'), OLD_END = Date.parse('2026-11-28T08:48:30Z');   // 23001's last minutes
const NEW_FROM = Date.parse('2026-11-28T09:02:00Z'), NEW_END = Date.parse('2026-11-28T09:07:00Z');   // 23002's first
const SHIFT = 11 * 60000;   // (the gap left, 3 minutes, must let the new number's first report lie 9 km on: trains.js HANDOVER_M_PER_MIN)
const OLD = '23001', NEW = '23002';

const lines = f => readFileSync(`data/${f}-${REC}.jsonl`, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const shift = (s, ms) => {
  if (!s) return s;
  const t = Date.parse(s);
  if (Number.isNaN(t)) return s;
  // (the same way of writing as the original: UTC with Z, or Swedish time with its offset)
  const m = /([+-]\d\d:\d\d)$/.exec(s);
  if (!m) return new Date(t - ms).toISOString();
  const off = (m[1][0] === '-' ? -1 : 1) * (Number(m[1].slice(1, 3)) * 60 + Number(m[1].slice(4))) * 60000;
  return new Date(t - ms + off).toISOString().replace('Z', m[1]);
};

const pos = [];
for (const p of lines('positions')) {
  const n = p.Train?.OperationalTrainNumber, got = Date.parse(p.got);
  if (n === OLD && got >= FROM && got <= OLD_END) pos.push(p);
  else if (n === NEW && got >= NEW_FROM && got <= NEW_END)
    pos.push({ ...p, got: shift(p.got, SHIFT), TimeStamp: shift(p.TimeStamp, SHIFT), ModifiedTime: shift(p.ModifiedTime, SHIFT) });
}
// The timetable rows: the old number's as recorded up to its end, the new number's moved like its positions.
const tt = [];
for (const a of lines('timetable')) {
  if (a.OperationalTrainNumber !== OLD && a.OperationalTrainNumber !== NEW) continue;
  const got = Date.parse(a.got);
  if (got > NEW_END) continue;
  if (got <= OLD_END) tt.push(a);
  else if (got >= NEW_FROM) tt.push({ ...a, got: shift(a.got, SHIFT), TimeAtLocation: shift(a.TimeAtLocation, SHIFT) });
}
const routes = lines('routes').filter(a => a.AdvertisedTrainIdent === NUMBER);
const out = `${REC}-handover`;
writeFileSync(`data/positions-${out}.jsonl`, pos.map(x => JSON.stringify(x)).join('\n') + '\n');
writeFileSync(`data/timetable-${out}.jsonl`, tt.map(x => JSON.stringify(x)).join('\n') + '\n');
writeFileSync(`data/routes-${out}.jsonl`, routes.map(x => JSON.stringify(x)).join('\n') + '\n');
console.log(`${out}: ${pos.length} positions (${pos.filter(p => p.Train.OperationalTrainNumber === OLD).length} as ${OLD}), ${tt.length} timetable rows, ${routes.length} route rows`);
