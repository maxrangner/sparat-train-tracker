// The fetcher's tunable rhythms (Max, 2026-12-07: "an internal setting ... without actually rebuilding"; yes to three).
// Lines in the fetcher's settings file (on the Linux PC /etc/sparat/fetcher.env; then `sudo systemctl restart
// sparat-fetcher`): no new version needed. Each has a range: a value outside it, or not a whole number, is refused
// (logged) and the normal value used. The fetcher's status says what it runs with (tuning); the monitor's page shows it.
// Only rhythms that change the number of writes and nothing in the files' formats: the live file's 5 s and the history's
// 15 minutes are in the file names released apps read (src/live-file.js) and stay in the code.
//   TUNE_TAP_ROUND_S   the card, board and day files' round (fetcher/tap-round.mjs): one of each kind every round, so each
//                      group's file every 32 rounds (16 min at 30 s, 32 min at 60 s). The changes file (taps-add) comes
//                      with each round and holds every change since the oldest of them: a tap is ~one round behind
//                      Trafikverket, and the changes file grows with the groups' age (~19 kB at 30 s, ~twice at 60 s).
//   TUNE_ADDS_S        the passings-add and planned-add files. Slower: a page back after a pause may miss passings
//                      older than the live file's 30 s and newer than the last -add file until the next passings file
//                      (10 min); a train new on the map gets its planned stops up to this much later.
//   TUNE_WRITE_CAP     the day's write cap (fetcher/upload.mjs, cost guard 4).
//   TUNE_LIVE_S        the live file's pace (format-lock prep, 2026-12-16): 5, 10, 15 or 20 s. Each file keeps its 5-s
//                      slot's name; the file says `every` and pages and apps from 2026-12-16 on read at that pace
//                      (src/files-source.js everyIn; older ones ask every 5 s and meet missing names). Half the writes
//                      are live files: at 10 s about 8,640 a day fewer (about a quarter). Off (5) unless the
//                      monthly pace mail warns; the map follows the trains a few seconds later at 10 s.
// Measured 2026-12-07 (a local fetcher, 57 minutes): about 36,600 writes a day at the normal values, 1.13 million a
// 31-day month (R2's free million: 32,250 a day); the round at 60 s saves about 5,400 a day.
export const TUNING = {
  TUNE_TAP_ROUND_S: { key: 'tapRoundS', normal: 30, min: 30, max: 120 },
  TUNE_ADDS_S: { key: 'addsS', normal: 60, min: 60, max: 120 },
  TUNE_WRITE_CAP: { key: 'writeCap', normal: 60000, min: 20000, max: 200000 },
  TUNE_LIVE_S: { key: 'liveS', normal: 5, min: 5, max: 20, step: 5 },
};

// cfg: the settings (KEY=value). -> { tapRoundS, addsS, writeCap, set: [names given and taken], refused: [names] }
export function readTuning(cfg = {}, log = () => {}) {
  const out = { set: [], refused: [] };
  for (const [name, { key, normal, min, max, step = 1 }] of Object.entries(TUNING)) {
    out[key] = normal;
    const raw = cfg[name];
    if (raw === undefined || String(raw).trim() === '') continue;
    const n = Number(String(raw).trim());
    if (!Number.isInteger(n) || n < min || n > max || n % step) {
      out.refused.push(name);
      log(`settings: ${name}=${String(raw).slice(0, 20)} refused (a whole number ${min}-${max}${step > 1 ? `, a multiple of ${step}` : ''}); the normal ${normal} is used`);
      continue;
    }
    out[key] = n;
    if (n !== normal) out.set.push(name);
  }
  return out;
}
