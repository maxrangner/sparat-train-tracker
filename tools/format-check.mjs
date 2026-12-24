// The files stay backwards compatible (HARD RULE, Max 2026-11-18: "data from the first app release and forward has to
// be backwards compatible"; "Changing now and up until first app release is fine"). Until the first app release to
// others, tools/file-formats.json says enforced: false and a break is only a warning; at that release it is set to true
// (and the formats written as released), and from then on a break fails. Every file the fetcher makes for the page and the apps (src/live-file.js, src/tap-files.js,
// fetcher/files.mjs, fetcher/timetable.mjs) must stay readable by every page and app already released: fields, row
// positions and file kinds may be ADDED (at the end of a row), never renamed, removed, moved or given another type or
// meaning. A change that can't keep that comes as a new set of files beside the old ones (src/live-file.js FORMAT + 1),
// the old ones made until no released app reads them, and Max is told before.
// This check holds the formats as released (tools/file-formats.json: every field's path and its types) and compares
// files built by the code now: a path that is gone, or has a type it never had, fails. New paths are only listed; they
// go into the list with --write once released (the list never loses a path).
// Every kind in the list is looked for (since 2026-11-19, TODO 37: a kind no longer made was never noticed). With
// --strict (this computer's own fetcher) a kind not made, or a file it names that can't be read, fails; without it
// (the site, which one.com sometimes answers slowly) both are notes. --wait <s>: until every kind is named by the live
// file (some are first made minutes after the start), at most that long.
// Types only: whether the values still MEAN the same to the released readers is tools/format-read-check.mjs.
// Run: node tools/format-check.mjs --files <address of the files> [--strict] [--wait <s>] [--write]
//   tools/check.mjs runs it against its own replaying fetcher (every kind, tap files from the recording's timetable;
//   --strict) and against the site (https://data.xn--sprat-nra.app/: the code running there; the site not answering
//   is a note).
// Exit code 0: compatible; 1: not; 2: no files found.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { LIVE_MS, HISTORY_MS, FORMAT, liveName, historyName, historySlot } from '../src/live-file.js';
import { GROUPS, GROUPS_MAX, groupOf } from '../src/tap-files.js';
import { keepOf } from '../fetcher/files.mjs';
import { KINDS as UPLOADED } from '../fetcher/upload.mjs';
import { sharedNumber } from '../src/share.js';

// ---------- The contract (format-lock prep, 2026-12-16): what every installed app works out for itself, without a
// file telling it, so it can never change once an app is out. Offline, from the code; recorded in file-formats.json's
// `contract` with --write. Equal, or (keep times, name length) at least as much; the allowed names may only grow.
// --contract: only this part (no files needed).
function contractNow() {
  const T = Date.parse('2026-12-16T12:00:00Z');
  const cf = readFileSync('tools/cloudflare.mjs', 'utf8');
  return {
    format: FORMAT,
    liveMs: LIVE_MS, liveName: liveName(T),                   // the live file's name from the clock (src/files-source.js)
    historyMs: HISTORY_MS, historyName: historyName(historySlot(T)),   // the day's files' names (Rewind)
    groups: GROUPS, groupOf: Object.fromEntries(['Cst', '91', 'Mc', '1154', 'G'].map(s => [s, groupOf(s)])),   // tap groups when the live file doesn't say
    groupsMax: GROUPS_MAX,                                    // the most a live file may say (two-digit names, Cloudflare's)
    keepMs: { live: keepOf('live'), history: keepOf('history') },   // a stopped fetcher's last files found (findLast)
    dataKinds: [...UPLOADED].sort(),                          // the names Cloudflare lets through (tools/cloudflare.mjs DATA_PREFIXES)
    nameMax: Number(/len\(\$\{PATH\}\) le (\d+)/.exec(cf)?.[1] ?? 0),   // ... and their longest
    countBytes: Number(/content-length"\]\[\*\] eq "(\d+)"/.exec(cf)?.[1] ?? 0),   // the count's one line (src/count.js)
    trainLink: sharedNumber('', '?train=1154') === '1154' && sharedNumber('#train=91', '') === '91',   // shared links
  };
}
function contractBreaks(was, now) {
  if (!was) return [];
  const out = [], eq = (k) => { if (JSON.stringify(was[k]) !== JSON.stringify(now[k])) out.push(`${k} was ${JSON.stringify(was[k])}, now ${JSON.stringify(now[k])}`); };
  for (const k of ['format', 'liveMs', 'liveName', 'historyMs', 'historyName', 'groups', 'groupsMax', 'groupOf', 'countBytes', 'trainLink']) if (k in was) eq(k);
  for (const [k, ms] of Object.entries(was.keepMs ?? {})) if (!(now.keepMs[k] >= ms)) out.push(`keepMs.${k} was ${ms}, now ${now.keepMs[k]} (shorter: a stopped fetcher's last files not found)`);
  for (const k of was.dataKinds ?? []) if (!now.dataKinds.includes(k)) out.push(`dataKinds: ${k} no longer let through by Cloudflare`);
  if (was.nameMax && !(now.nameMax >= was.nameMax)) out.push(`nameMax was ${was.nameMax}, now ${now.nameMax}`);
  return out;
}
if (process.argv.includes('--contract')) {
  const l = existsSync('tools/file-formats.json') ? JSON.parse(readFileSync('tools/file-formats.json', 'utf8')) : {};
  const now = contractNow(), b = contractBreaks(l.contract, now);
  for (const x of b) console.log(`FAIL contract: ${x}`);
  if (process.argv.includes('--write')) { l.contract = now; writeFileSync('tools/file-formats.json', JSON.stringify(l, null, 1) + '\n'); }
  console.log(`${b.length ? 'format-check FAILED' : 'format-check ok'}: the contract${l.contract ? '' : ' (none recorded yet)'}${b.length ? `, ${b.length} broken` : ', as recorded'}${process.argv.includes('--write') ? '; written' : ''}`);
  if (b.length && !l.enforced) { console.log('note: not enforced yet: only a warning'); process.exit(0); }
  process.exit(b.length ? 1 : 0);
}

const arg = n => { const i = process.argv.indexOf(n); return i < 0 ? null : process.argv[i + 1]; };
const BASE = (arg('--files') ?? 'https://data.xn--sprat-nra.app/').replace(/\/?$/, '/');
const WRITE = process.argv.includes('--write');
const STRICT = process.argv.includes('--strict');
const WAIT_MS = Number(arg('--wait') ?? 0) * 1000;
const LIST = 'tools/file-formats.json';
const MAPS = new Set(['files', 'ops', 'brands']);   // objects whose keys are data (a kind, a train number, a train)
// Kinds made more seldom than a check waits (2026-11-22: the day's history files, one when a quarter of an hour ends):
// not waited for, and not made yet is a note, also with --strict (their types are checked whenever one is there;
// tools/history-check.mjs reads them back offline every time).
// The day's overview too (TODO 121, 2026-12-16): made when a quarter ends, so the check's replay (on the real clock)
// made one only when a quarter happened to end within its wait, and failed otherwise.
const SELDOM = { history: HISTORY_MS, daysum: HISTORY_MS };

// Every path in a value and the types seen there: "trains[][2]" number, "files{}" string, ...
// partial: paths not in every element of their list (a row's position past the shortest row; a field some objects
// lack): optional, so a file where none has it isn't a path gone (2026-12-16: disruptions[].sections[][2], a
// section's third place, failed whenever no section had one).
function paths(v, at, out, seen, partial = new Set()) {
  const add = t => (out[at] ??= new Set()).add(t);
  if (v === null || v === undefined) return add('null');
  if (Array.isArray(v)) {
    add('array');
    if (v.length) seen.add(at);
    const els = v.slice(0, 300);
    const rows = els.filter(Array.isArray), objs = els.filter(e => e && typeof e === 'object' && !Array.isArray(e));
    if (rows.length) {
      const short = Math.min(...rows.map(r => r.length)), long = Math.max(...rows.map(r => r.length));
      for (let i = short; i < long; i++) partial.add(`${at}[][${i}]`);
    }
    if (objs.length > 1) {
      const keys = new Set(objs.flatMap(Object.keys));
      for (const k of keys) if (!objs.every(o => k in o)) partial.add(`${at}[].${k}`);
    }
    for (const el of els) {
      if (Array.isArray(el)) { add('rows'); el.forEach((x, i) => paths(x, `${at}[][${i}]`, out, seen, partial)); }
      else paths(el, `${at}[]`, out, seen, partial);
    }
    return;
  }
  if (typeof v === 'object') {
    add('object');
    const key = at.split('.').at(-1);
    if (MAPS.has(key)) { if (Object.keys(v).length) seen.add(at); for (const x of Object.values(v).slice(0, 300)) paths(x, `${at}{}`, out, seen, partial); return; }
    for (const [k, x] of Object.entries(v)) paths(x, at ? `${at}.${k}` : k, out, seen, partial);
    return;
  }
  add(typeof v);
}
const kindOf = name => name.replace(/-\d+\.json$/, '').replace(/^(card|board|day)-\d\d$/, '$1');

// The newest live file and the files it names.
// One file; a refusal or a slow answer is tried twice more (one.com answers some quick runs of requests slowly).
async function json(name) {
  for (let i = 0; i < 3; i++) {
    try { const r = await fetch(BASE + name, { signal: AbortSignal.timeout(15000) }); if (r.status === 404) return null; if (r.ok) return await r.json(); } catch { /* again */ }
    await new Promise(res => setTimeout(res, 1000));
  }
  return null;
}
const list = existsSync(LIST) ? JSON.parse(readFileSync(LIST, 'utf8')) : { about: '', kinds: {} };
const newestLive = async () => {
  for (let k = 1; k <= 6; k++) { const f = await json(`live-${Math.floor(Date.now() / LIVE_MS) - k}.json`).catch(() => null); if (f) return f; }
  return null;
};
const namedKinds = f => new Set(['live', ...Object.values(f?.files ?? {}).map(kindOf)]);
let live = await newestLive();
const until = Date.now() + WAIT_MS;
while (Date.now() < until && Object.keys(list.kinds).some(k => !SELDOM[k] && !namedKinds(live).has(k))) {
  await new Promise(res => setTimeout(res, 10000));
  live = (await newestLive()) ?? live;
}
if (!live) { console.log(`format-check: no live file at ${BASE}`); process.exit(2); }
const files = { live }, missing = [];
for (const [kind, name] of Object.entries(live.files ?? {})) {
  const k = kindOf(name);
  if (files[k] || kind === 'live') continue;   // one of each: card-00 stands for every card group
  files[k] = await json(name).catch(() => null);
  if (!files[k]) missing.push(k);
}
let broken = 0;
// Every kind ever released must still be made (and readable).
const notMade = Object.keys(list.kinds).filter(k => !(k in files) && !SELDOM[k]);
const notYet = Object.keys(list.kinds).filter(k => !(k in files) && SELDOM[k]);
if (notYet.length) console.log(`note not made yet (one every ${SELDOM[notYet[0]] / 60000} minutes): ${notYet.join(', ')}`);
if (STRICT) {
  for (const k of notMade) { console.log(`FAIL ${k}: no such file is made any more (not named by the live file)`); broken++; }
  for (const k of missing) { console.log(`FAIL ${k}: named by the live file but can't be read`); broken++; }
}
const added = [], notSeen = [], notes = [];
list.optional ??= {};
// The contract (above), from the code.
for (const x of contractBreaks(list.contract, contractNow())) { console.log(`FAIL contract: ${x}`); broken++; }
// The live file's names (2026-12-16): every kind it ever named is still named (--strict: a stopped kind is the
// check's fetcher's own doing), each as <kind>-<time>.json, the shape a released reader keeps and Cloudflare lets
// through.
const named = live.files && typeof live.files === 'object' ? live.files : {};
for (const [k, name] of Object.entries(named)) {
  if (!new RegExp(`^${k.replace(/[-]/g, '\\-')}-\\d+\\.json$`).test(String(name)) || String(name).length + 1 > (list.contract?.nameMax ?? 48)) {
    console.log(`FAIL live: files.${k} names "${name}" (wanted ${k}-<time>.json, at most ${(list.contract?.nameMax ?? 48) - 1} characters)`); broken++;
  }
}
const keysWere = list.fileKeys ?? [];
for (const k of keysWere.filter(k => !(k in named))) {
  if (STRICT && !SELDOM[kindOf(`${k}-1.json`)]) { console.log(`FAIL live: files.${k} is no longer named`); broken++; } else notes.push(`files.${k} not named now`);
}
for (const [kind, f] of Object.entries(files)) {
  if (!f) continue;
  // Every file says its format (src/live-file.js FORMAT, every kind since 2026-12-16): a reader meeting another asks
  // to be updated.
  if (f.v !== FORMAT) { console.log(`FAIL ${kind}: v is ${JSON.stringify(f.v)}, not ${FORMAT}`); broken++; }
  const out = {}, seen = new Set(), partial = new Set();
  paths(f, '', out, seen, partial);
  const now = Object.fromEntries(Object.entries(out).map(([p, s]) => [p, [...s].sort()]));
  const known = list.kinds[kind] ?? {}, optional = new Set(list.optional[kind] ?? []);
  const isOptional = p => [...optional].some(o => p === o || p.startsWith(`${o}.`) || p.startsWith(`${o}[`));
  for (const [p, types] of Object.entries(known)) {
    if (!now[p]) {
      // Under an empty list or map nothing can be seen (a replay's taps-index has no public numbers: ops is {}),
      // and an optional path may be missing; otherwise the path is gone.
      const under = [...seen].some(s => p.startsWith(s));
      if ((!under && /[[{]/.test(p)) || isOptional(p)) { notSeen.push(`${kind}: ${p}`); continue; }
      console.log(`FAIL ${kind}: "${p}" is gone (was ${types.join('/')})`); broken++; continue;
    }
    // Empty (null) and a value are both normal for a field that has been empty before (an expected time is often
    // empty); a field only ever seen empty may show any type. Anything else new is a change of type. A field never
    // seen empty that now is (2026-12-16): released readers may not expect it: a failure from this computer's own
    // fetcher (--strict, a fixed recording), a note from the site (real data may be empty one day).
    const strange = types.every(t => t === 'null') ? [] : now[p].filter(t => t !== 'null' && !types.includes(t));
    if (strange.length) { console.log(`FAIL ${kind}: "${p}" is now ${strange.join('/')} (was ${types.join('/')})`); broken++; }
    if (!types.includes('null') && now[p].includes('null')) {
      if (STRICT) { console.log(`FAIL ${kind}: "${p}" is now sometimes empty (never was)`); broken++; } else notes.push(`${kind}: ${p} empty for the first time`);
    }
  }
  for (const p of Object.keys(now)) if (!known[p]) added.push(`${kind}: ${p}`);
  if (WRITE) {
    list.kinds[kind] = { ...known };
    for (const [p, types] of Object.entries(now)) list.kinds[kind][p] = [...new Set([...(known[p] ?? []), ...types])].sort();
    // (optional: seen in some elements and not others; an optional path stays optional. Never one that is simply
    // missing now: that would hide a break)
    const opt = new Set([...optional, ...partial]);
    if (opt.size) list.optional[kind] = [...opt].sort();
  }
}
if (WRITE) {
  list.enforced ??= false;
  list.fileKeys = [...new Set([...keysWere, ...Object.keys(named)])].sort();
  list.contract = contractNow();
  list.about = `The files' formats as released (tools/format-check.mjs): a path may be added, never removed or given another type. Written with --write; never edited by hand to drop a path. optional: paths that may be missing (a list's later places; only ever added, by --write or by hand with the reason in git). contract: what every app works out without a file (names from the clock, groups, keep times, Cloudflare's names), compared with the code. fileKeys: every name the live file's files has given.`;
  writeFileSync(LIST, JSON.stringify(list, null, 1) + '\n');
}
if (notes.length) console.log(`note ${notes.slice(0, 6).join('; ')}${notes.length > 6 ? ` (+${notes.length - 6})` : ''}`);
const kinds = Object.keys(files).filter(k => files[k]).length;
if (!STRICT && missing.length) console.log(`note not read (gone or not answering): ${missing.join(', ')}`);
if (!STRICT && notMade.length) console.log(`note not named by the live file: ${notMade.join(', ')}`);
if (added.length && !WRITE) console.log(`note ${added.length} new path(s), not yet in ${LIST} (add with --write once released): ${added.slice(0, 5).join(', ')}${added.length > 5 ? ' …' : ''}`);
console.log(`${broken ? 'format-check FAILED' : 'format-check ok'}: ${kinds} kinds of file at ${BASE}${broken ? `, ${broken} path(s) broken` : ', nothing removed or changed'}${notSeen.length ? `; ${notSeen.length} not seen (empty lists)` : ''}${WRITE ? `; written to ${LIST}` : ''}`);
if (broken && !list.enforced) { console.log('note: not enforced yet (until the first app release, tools/file-formats.json enforced: false): only a warning'); process.exit(0); }
process.exit(broken ? 1 : 0);
