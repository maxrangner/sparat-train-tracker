// A recording's positions as the page reads them (src/trains-source.js toRecord: the same fields and the same report
// time, src/report-time.js), for the replay tools: [{ id, lon, lat, speed, bearing, time, got, gone }], by arrival.
import { readFileSync } from 'node:fs';
import { reportTime } from '../../src/report-time.js';

// A whole recording's file in data/ (tools/collect.mjs: <kind>-<start, ISO with dashes>.jsonl), not a fixture cut from one
// (a name going on after the time: tools/handover-fixture.mjs's -handover, a scratch cut's -0920; 2026-11-28, the code
// review of TODO 77: places-check's last two files were a fixture and its own recording).
export const isRecording = (f, kind = null) => {
  const m = /^(positions|routes|timetable)-\d{4}-\d\d-\d\dT[\d-]+Z\.jsonl$/.exec(f);
  return Boolean(m) && (kind === null || m[1] === kind);
};

export function readPositions(file, keep = () => true) {
  const recs = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line || !keep(line)) continue;
    const p = JSON.parse(line);
    const m = /POINT \(([-\d.]+) ([-\d.]+)/.exec(p?.Position?.WGS84 ?? '');
    if (!m || !p.Train) continue;
    recs.push({
      id: `${p.Train.OperationalTrainNumber}/${(p.Train.JourneyPlanDepartureDate ?? p.Train.OperationalTrainDepartureDate).slice(0, 10)}`,   // the trip's day, as toRecord (2026-11-22)
      lon: Number(m[1]), lat: Number(m[2]), speed: p.Speed ?? null, bearing: p.Bearing ?? null,
      time: reportTime(p, p.via === 'start'), got: Date.parse(p.got), gone: p.Deleted === true || p.Status?.Active === false,
    });
  }
  return recs.sort((a, b) => a.got - b.got);
}
