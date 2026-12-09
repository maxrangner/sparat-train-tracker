// The check to run before merging a change: the replays (tools/motion-check.mjs on the chosen recordings,
// tools/recordings.json, held to tools/check-limits.mjs), the offline checks of the fetcher and the file reader, the
// file formats, and the screens (when the page is running: npm run dev, or PAGE=<its address>).
// Run: node tools/check.mjs [--full] [--round | --failed] [--library | --all] [--rebaseline]   exit code 0: all good; 1: something failed
//   --full  run every check, also those whose inputs are unchanged (a reason told to Max first; a release doesn't since
//           2026-12-03: it runs what changed, fails on screens it couldn't run and lists checks that ran only partly)
//   --round  a round's check on its collecting branch: the checks kept for before main (the UI sweep) wait, named;
//            the check into main runs them (Max, 2026-11-25: "limit when used")
//   --failed  only the checks that failed in this folder's last run (data/.check-last.json), after a fix of them; the
//            others stay as they were, so the next plain check runs what has changed (Max, 2026-11-25: "Yes all. Go")
//   --library  the library recordings too;  --all  every recording in data/, listed or not
//   --rebaseline  replay and accept the numbers as they are now (tools/baseline.json)
// Since 2026-11-21 (Max: "even the smallest fixes needs long tests"): each check knows what it reads (its code, found
// by tools/lib/deps.mjs from the imports, plus the data it uses) and is skipped when none of it has changed since it
// last passed (data/.check-stamps.json, shared by every working folder through the data link); a skipped check is
// named. The checks run four at a time (AT_ONCE; the run is capped at 90 % CPU), the longest first; one that only waits
// (the file formats) runs beside them; one measuring smoothness (the splash) runs alone at the end. Each check's output is printed when it ends; the times close the run.
import { readdirSync, statSync, readFileSync, writeFileSync, existsSync, renameSync, realpathSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { RUSH_HOUR, CARD_HOUR, PAGE, launch } from './lib/browser.mjs';
import { depsOf, filesIn, stampOf } from './lib/deps.mjs';
import { capSelf, oneCheckAtATime } from './lib/cpu-cap.mjs';
import { MARGINS, judge, FOLLOW_MIN, FOLLOW_ON, FOLLOW_FLIPS } from './check-limits.mjs';

// The PC stays usable: one check at a time on this PC, the whole run at most 90 % of the CPU at below-normal priority
// (Max, 2026-11-23; tools/lib/cpu-cap.mjs).
await oneCheckAtATime();
capSelf();
const T0 = Date.now();
const REBASE = process.argv.includes('--rebaseline');
// One result per content (2026-12-03, the test review, docs/test-system.md): a check that passed on exactly these inputs
// never runs again, a release included (until then a release ran everything, ~30 minutes on the files the check before
// main had just passed). --full stays, for a reason told to Max.
const ALL = process.argv.includes('--full') || REBASE;
// Git's own tools (tar, sha256sum, cmp, bash) for the tools that need them (linux-update-check): under PowerShell they
// are not on the path, under the Bash tool the test browser can't start, so a release ran in neither (2026-12-03).
const GIT_TOOLS = 'C:\\Program Files\\Git\\usr\\bin';
if (process.platform === 'win32' && existsSync(GIT_TOOLS) && !(process.env.PATH ?? '').includes(GIT_TOOLS)) process.env.PATH = `${GIT_TOOLS};${process.env.PATH}`;
// What every result also depends on: Node's version and the libraries really installed (not only the lock file: a
// folder installed from another lock tested other libraries; node_modules/.package-lock.json is npm's record of them).
const sha = f => (existsSync(f) ? createHash('sha256').update(readFileSync(f)).digest('hex') : 'none');
const ENV = `node ${process.version}; libs ${sha('node_modules/.package-lock.json')}`;
let SCREEN_ENV = '';   // the browser the screens run in (set below, once the page is known)
// Four at a time (2026-11-23, Max: "MUCH MUCH too slow"): the run is held to 90 % of the CPU below normal priority
// (tools/lib/cpu-cap.mjs), so the PC stays usable; until then two, the only guard. SPARAT_AT_ONCE= to change it.
const AT_ONCE = Math.max(1, Number(process.env.SPARAT_AT_ONCE) || 4);
const secs = ms => Math.round(ms / 1000);
// A round's check and a rerun of what failed (2026-11-25). A release runs the plain check (what changed since a pass).
const RELEASE = Boolean(process.env.SPARAT_RELEASE);
const ROUND = process.argv.includes('--round') && !RELEASE;
const LAST = 'data/.check-last.json';   // per working folder: the names that failed in its last run
const lastRuns = existsSync(LAST) ? JSON.parse(readFileSync(LAST, 'utf8')) : {};
// (a recording or page problem is kept as PLAIN_RUN: --failed then runs the plain check, not "nothing to rerun"; the code review of 2026-11-28)
const PLAIN_RUN = '(a recording or page problem)';
let FAILED_ONLY = process.argv.includes('--failed') && !RELEASE ? (lastRuns[process.cwd()]?.failed ?? null) : null;
if (process.argv.includes('--failed') && !RELEASE) {
  if (!FAILED_ONLY) { console.log('no earlier run recorded in this folder: run node tools/check.mjs'); process.exit(1); }
  if (FAILED_ONLY.includes(PLAIN_RUN)) { console.log('the last run here had a recording or page problem: the plain check runs'); FAILED_ONLY = null; }
}
if (FAILED_ONLY) {
  // (said as it is, v1 review r9-8: "the last check here passed" was also said after a --failed rerun, which runs only
  // what failed, and nothing here looks at what has changed since; exit 0 as before)
  if (!FAILED_ONLY.length) { console.log(`nothing failed in the last run here (${lastRuns[process.cwd()].when}): nothing to rerun. What has changed since its checks passed is not looked at by --failed: the plain node tools/check.mjs runs that`); process.exit(0); }
  console.log(`rerunning only what failed in the last run here (${lastRuns[process.cwd()].when}): ${FAILED_ONLY.join(', ')}`);
}
const unchecked = [];   // names whose tool had nothing to check with (exit 3): not stamped; a release fails them
// [name, why, changed]: not run this time (--round, --failed); changed: a file it reads has changed since it last
// passed (or it never passed), the others are the ones that run every time (they have no stamp)
const held = [];
const wanted = (name, beforeMain, changed = false) => {
  if (FAILED_ONLY && !FAILED_ONLY.includes(name)) { held.push([name, 'did not fail', changed]); return false; }
  if (ROUND && beforeMain) { held.push([name, 'before main only', changed]); return false; }
  return true;
};

// ---------- the recordings ----------
// tools/recordings.json says each kept recording's role. The core is replayed every time the replay runs; --library
// adds the library; --all replays every recording in data/ (over 1 MB, so a minute's test is left out). A recording in
// data/ that isn't in the list is unsorted: named here, not replayed.
const LIST = JSON.parse(readFileSync('tools/recordings.json', 'utf8'));
const MODE = process.argv.includes('--all') ? 'all' : process.argv.includes('--library') ? 'library' : 'core';
const inData = readdirSync('data').filter(f => f.startsWith('positions-') && f.endsWith('.jsonl'));
const listed = new Set(LIST.recordings.map(x => `positions-${x.name}.jsonl`));
let failed = 0;
const sums = new Map();   // file -> its SHA-256 now
for (const x of LIST.recordings) for (const kind of ['positions', 'timetable']) {
  const want = x[kind], f = `data/${kind}-${x.name}.jsonl`;
  if (!want) continue;
  if (!existsSync(f)) {
    console.log(`${x.role === 'core' ? 'FAIL' : 'note'} ${f} is listed (${x.role}) but missing`);
    if (x.role === 'core') failed++;
  } else {
    const sum = createHash('sha256').update(readFileSync(f)).digest('hex');
    sums.set(f, sum);
    if (statSync(f).size === want.bytes && sum === want.sha256) continue;
    // A core recording that isn't the chosen one fails the check: its numbers mean nothing then.
    console.log(`${x.role === 'core' ? 'FAIL' : 'note'} ${f} differs from tools/recordings.json (size or SHA-256): not the recording that was chosen`);
    if (x.role === 'core') failed++;
  }
}
const unsorted = inData.filter(f => !listed.has(f) && statSync(`data/${f}`).size > 1e6);
if (unsorted.length) console.log(`note unsorted, not replayed (add to tools/recordings.json to use): ${unsorted.join(', ')}`);
const recordings = (MODE === 'all' ? inData.filter(f => statSync(`data/${f}`).size > 1e6)
  : LIST.recordings.filter(x => x.role === 'core' || (MODE === 'library' && x.role === 'library')).map(x => `positions-${x.name}.jsonl`))
  .filter(f => existsSync(`data/${f}`)).sort();

// ---------- what each check reads ----------
// The replay: the train code the replaying tools use (found from their imports), the limits, the accepted numbers,
// the rail network, the stations and the replayed recordings' contents. Not this file and not the list's other
// entries (since 2026-11-21: an edit to either started a 7-minute replay for nothing).
// Also the stopping places (public/stop-places.json: motion-check and route-follow-check read it with readFileSync,
// so the imports don't find it) and each recording's saved routes (data/routes-<name>.jsonl, read by route-follow-check
// when it is there): a new stop-places file from tools/stop-places.mjs left the replay "skipped", its numbers (past
// stop, a must-be-0 rule; the stand without GPS; the line-follow share) not measured again (v1 review r9-6).
const REPLAY_FILES = [...depsOf('tools/motion-check.mjs', 'tools/path-check.mjs', 'tools/route-follow-check.mjs'),
  'src/clock.js', 'tools/check-limits.mjs', 'tools/baseline.json', 'public/rail-net.json', 'public/stop-places.json', 'data/stations.json'];
const replayExtra = MODE + recordings.flatMap(f => [f, f.replace('positions-', 'timetable-'), f.replace('positions-', 'routes-')]).filter(f => existsSync(`data/${f}`))
  .map(f => `${f}:${sums.get(`data/${f}`) ?? createHash('sha256').update(readFileSync(`data/${f}`)).digest('hex')}`).join();
// The page: all its code, its files, its build settings and libraries, and the recordings the screens replay.
const replayData = name => ['positions', 'timetable', 'routes'].map(k => `data/${k}-${name}.jsonl`);
const PAGE_FILES = [...filesIn('src', 'public', 'index.html'), 'vite.config.js', 'package-lock.json', 'data/stations.json',
  ...replayData(CARD_HOUR), ...replayData(RUSH_HOUR)];
// The fetcher (its code from the imports, and the libraries).
const FETCHER_FILES = [...depsOf('fetcher/main.mjs'), 'package-lock.json'];
const SAVED_DAYS = filesIn('data/measure').filter(f => /\/day-[^/]*\.json$/.test(f));

const STAMPS = 'data/.check-stamps.json';
const stamps = existsSync(STAMPS) ? JSON.parse(readFileSync(STAMPS, 'utf8')) : {};
// (the temporary file named per run: two working folders' checks saving at once renamed each other's, TODO 56)
function saveStamp(name, stamp, half = null, browser = null) {
  const now = existsSync(STAMPS) ? JSON.parse(readFileSync(STAMPS, 'utf8')) : {};   // another folder's check may have written meanwhile
  now[name] = { stamp, when: new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC', ...(half ? { partial: half } : {}), ...(browser ? { browser } : {}) };
  writeFileSync(`${STAMPS}.${process.pid}.tmp`, JSON.stringify(now, null, 1));
  renameSync(`${STAMPS}.${process.pid}.tmp`, STAMPS);
}
// Each check's last measured time (any outcome), so the longest start first (2026-12-03: a hand-set order put
// dates-check, 200 s, near the end of the four-at-a-time part); a check never timed keeps its hand-set order.
const TIMES = 'data/.check-times.json';
const lastTimes = existsSync(TIMES) ? JSON.parse(readFileSync(TIMES, 'utf8')) : {};

// ---------- running ----------
// A tool's output, captured (printed when it ends, so two at once don't mix).
function tool(args, { env } = {}) {
  return new Promise((res) => {
    const p = spawn(process.execPath, args, { env: env ? { ...process.env, ...env } : process.env });
    let out = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { out += d; });
    p.on('close', status => res({ status, out: out.trimEnd() }));
  });
}
const lastLine = s => s.trim().split('\n').at(-1) ?? '';
const freePort = () => new Promise((res, rej) => { const s = createServer().once('error', rej).listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });

const times = [];       // [name, seconds]
const skipped = [];     // [name, when it last passed]
const failures = [];
// A check: its name, the files it reads (null: always run, for checks of a second or ones asking online), and run()
// -> true when it passed (it prints its own lines). wait: it only waits (runs beside the two, not in their place);
// alone: it measures smoothness, so it runs after the others, with nothing beside it; beforeMain: it waits in a
// round's check (--round) for the check into main.
// The stamp: the files' contents, the check's name and ENV (and for the screens the browser they ran in, SCREEN_ENV).
// Computed again after the run and saved only if the same (a file changed during a 20-minute run: the pass was for
// neither version; the test review, 2026-12-03). A pass with parts not checked (live data not there now: a tool's
// "not checked" lines) is partial: named at the end, a release lists them, and it is not stamped, so it runs again
// next time (2026-12-04, v1 review r9-1, Max: all ticked: it was stamped as a full pass, and the release then skipped
// it without a word); a stamp saved partial before that is not skipped either.
const partial = [];     // [name, the lines]
// Every failure, written down (2026-12-03, the test review: false alarms were fixed one by one and never counted, so they
// kept coming): data/.check-failures.jsonl, one line each: when, folder, branch, commit, the check, its FAIL lines, and
// its cause once the session has found it (node tools/check-cause.mjs <check> real|test|busy "<what>"): real (the
// code), test (the check's own fault), busy (the PC; fixed to wait, never just rerun: CLAUDE.md). Named at each end.
const FAILLOG = 'data/.check-failures.jsonl', failLines = new Map();
const gitLine = (...a) => { try { return spawnSync('git', a, { encoding: 'utf8' }).stdout.trim(); } catch { return ''; } };
function logFailure(name, stamp) {
  const row = { when: new Date().toISOString(), folder: process.cwd(), branch: gitLine('branch', '--show-current'), commit: gitLine('rev-parse', '--short', 'HEAD'),
    check: name, lines: failLines.get(name) ?? [], stamp, cause: null };
  try { writeFileSync(FAILLOG, JSON.stringify(row) + '\n', { flag: 'a' }); } catch { /* the log is a help, never a failure */ }
}
function check(name, files, run, { wait = false, order = 0, alone = false, beforeMain = false, screen = false } = {}) {
  const stampNow = () => (files ? stampOf(files, `${name}; ${ENV}${screen ? `; ${SCREEN_ENV}` : ''}`) : null);
  const stamp = stampNow();
  if (!ALL && stamp && stamps[name]?.stamp === stamp && !stamps[name].partial) { skipped.push([name, stamps[name].when]); return null; }
  if (!wanted(name, beforeMain, Boolean(stamp) && stamps[name]?.stamp !== stamp)) return null;
  return { name, wait, order: lastTimes[name] ?? order, alone, go: async () => {
    const t = Date.now();
    let ok = false;
    try { ok = await run(name); } catch (e) { console.log(`FAIL ${name}: ${e.message}`); failLines.set(name, [e.message]); }
    times.push([name, secs(Date.now() - t)]);
    // (a tool that had nothing to check with says so by exit 3: it was stamped as passed before; the code review of 2026-11-28)
    if (ok === UNCHECKED) { unchecked.push(name); if (RELEASE) failures.push(name); return !RELEASE; }
    if (!ok) { failures.push(name); logFailure(name, stamp); return false; }
    const half = Array.isArray(ok) ? ok : null;
    if (half) partial.push([name, half]);
    if (half && stamp) console.log(`note ${name}: passed with parts not checked: not stamped, it runs again next time`);
    else if (stamp && stampNow() !== stamp) console.log(`note ${name}: a file it reads changed during the run: not stamped, it runs again next time`);
    else if (stamp) saveStamp(name, stamp, null, screen ? SCREEN_ENV : null);
    return true;
  } };
}
// The usual shape: run a tool, print all it says (or only its last line), passed on exit code 0 (with its "not checked"
// lines, when it has any: a partial pass).
const UNCHECKED = 'unchecked';
const notChecked = out => out.split('\n').filter(l => /not checked|nothing checked/i.test(l) && !/^\s*FAIL/.test(l)).map(l => l.trim());
const plain = (args, { short = false, env } = {}) => async (name) => {
  const r = await tool(args, { env });
  if (r.status !== 0 && r.status !== 3) failLines.set(name, r.out.split('\n').filter(l => /^\s*FAIL/.test(l)).map(l => l.trim()).slice(0, 5));
  if (r.status === 3) { console.log(`note not checked: ${lastLine(r.out)}`); return UNCHECKED; }
  if (r.status === 0 && notChecked(r.out).length) {
    console.log(short ? `ok   ${lastLine(r.out)}` : r.out);
    return notChecked(r.out);
  }
  console.log(short ? `${r.status === 0 ? 'ok  ' : 'FAIL'} ${lastLine(r.out)}` : r.out);
  if (r.status !== 0 && short) console.log(r.out.split('\n').filter(l => l.startsWith('FAIL')).join('\n'));
  return r.status === 0;
};

// ---------- the checks ----------
const jobs = [];
const add = j => { if (j) jobs.push(j); };

// No secret in any file git tracks (plan to beta phase B, 2026-11-17); a search that can't run fails too.
add(check('secrets', null, plain(['tools/key-search.mjs', '--git'], { short: true })));
// Known problems in the libraries the Linux PC runs (npm's own list, asked online; Codex's review, 2026-11-17): high
// or critical there fails the check; in the page's other libraries it is a note; npm not answering is a note.
add(check('libraries', null, async () => {
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages, linux = new Set(), todo = ['aws4fetch', 'nodemailer'];
  while (todo.length) { const n = todo.pop(); if (linux.has(n)) continue; linux.add(n); const e = lock[`node_modules/${n}`] ?? {}; todo.push(...Object.keys(e.dependencies ?? {}), ...Object.keys(e.optionalDependencies ?? {})); }
  const a = spawnSync('npm audit --omit=dev --json', { encoding: 'utf8', shell: true, timeout: 60000 });
  let v = null;
  try { v = JSON.parse(a.stdout).vulnerabilities; } catch { /* no answer */ }
  if (!v) { console.log('note the libraries\' known problems could not be asked (npm audit gave no answer)'); return true; }
  const bad = Object.values(v).filter(x => ['high', 'critical'].includes(x.severity));
  const there = bad.filter(x => linux.has(x.name)), other = bad.filter(x => !linux.has(x.name));
  console.log(`${there.length ? 'FAIL' : 'ok  '} libraries on the Linux PC (${linux.size}): ${there.length ? there.map(x => `${x.name} (${x.severity})`).join(', ') : 'no known high or critical problems'}`);
  if (other.length) console.log(`note the page's libraries: ${other.map(x => `${x.name} (${x.severity})`).join(', ')}`);
  return there.length === 0;
}));
// The fetcher writes only in Spårat's own bucket in R2 (a pretend bucket, no network; plan to beta step 1).
add(check('upload-check', depsOf('tools/upload-check.mjs'), plain(['tools/upload-check.mjs'], { short: true }), { order: 17 }));
// Taps from files (plan step 4): a saved day's timetable through the files' format and back, offline. A second.
add(check('taps-check', null, plain(['tools/taps-check.mjs', '--format'], { short: true })));
// The monitor's mail rules on made-up timelines (offline, under a second; in the check since 2026-11-22).
// monitor-check also runs monitor/main.mjs itself for a few seconds (2026-11-23).
add(check('monitor-check', depsOf('tools/monitor-check.mjs', 'monitor/main.mjs'), plain(['tools/monitor-check.mjs'], { short: true })));
// The viewer count (2026-11-23): the page's sending, the fetcher's counting, the counter (count/worker.mjs on Node's SQLite; count/i.php on PHP until 2026-12-07).
add(check('viewers-check', [...depsOf('tools/viewers-check.mjs'), '.env'], plain(['tools/viewers-check.mjs'], { short: true })));
// The cost guard (guard/worker.mjs) and its public answer (count/worker.mjs /guard), offline (2026-12-08, the review of the move).
add(check('guard-check', depsOf('tools/guard-check.mjs'), plain(['tools/guard-check.mjs'], { short: true })));
// My trains: direct trains and changes from two whole-day boards, on the saved day of 17 Nov (offline, ~10 s; 2026-11-22).
// It also reads every code file under src/ (no look-behind anywhere: Safari 16.2-16.3 cannot read one), which the
// imports don't show: named here, so a change in any of them runs it again (2026-12-05).
add(check('trips-check', [...depsOf('tools/trips-check.mjs'), ...filesIn('src').filter(f => /\.m?js$/.test(f)), 'data/measure/day-2026-11-17.json'],
  plain(['tools/trips-check.mjs'], { short: true })));
// What the page keeps in the browser's storage (the settings, the stars, saved trips and pinned changes): stored text
// of the wrong shape, a newer version's store, two tabs, a full storage, a phone with a wrong date (offline, Node only,
// 49 cases in seconds; in the check since 2026-12-05). src/settings.js and src/favourites.js are named here: the tool
// loads them by a path it builds (`../src/${file}`), which the imports don't show; today they are found only by way
// of src/my-trains.js.
add(check('store-check', depsOf('tools/store-check.mjs', 'src/settings.js', 'src/favourites.js'), plain(['tools/store-check.mjs'], { short: true })));
// "You seem to be on 231": a phone riding recorded trains is offered the right one; standing, a car, poor fixes not (~5 s).
add(check('seem-on-check', [...depsOf('tools/seem-on-check.mjs'), 'data/positions-2026-11-19T22-28-02-750Z.jsonl'], plain(['tools/seem-on-check.mjs'], { short: true })));
// The shop window's tour: the fastest, a real meeting, when it starts (the rush of 17 Nov; ~20 s; 2026-11-22).
add(check('tour-check', [...depsOf('tools/tour-check.mjs'), 'data/positions-2026-11-17T15-00-00-001Z.jsonl'], plain(['tools/tour-check.mjs'], { short: true })));
// The sun's line against published sunrise and sunset times (offline, under a second; 2026-11-22).
add(check('sun-check', depsOf('tools/sun-check.mjs'), plain(['tools/sun-check.mjs'], { short: true })));
// An odd row stops no feed (positions, passings, a reader that throws; offline, under a second; 2026-11-22).
add(check('stream-guard-check', depsOf('tools/stream-guard-check.mjs'), plain(['tools/stream-guard-check.mjs'], { short: true })));
// The fetcher's planned-route questions when one fails: the rest still asked (offline, under a second; 2026-11-22).
add(check('ask-routes-check', depsOf('tools/ask-routes-check.mjs'), plain(['tools/ask-routes-check.mjs'], { short: true })));
// Night trains keep all their stops in the fetcher's memory past midnight (the saved day of 17 Nov; ~15 s; 2026-11-22).
add(check('night-trains-check', [...depsOf('tools/night-trains-check.mjs'), 'data/measure/day-2026-11-17.json'],
  plain(['tools/night-trains-check.mjs'], { short: true })));
// The date passes (TODO 62): four nights on a fake clock, in Swedish time and in UTC (~2.5 min; 2026-11-22).
add(check('dates-check', [...depsOf('tools/dates-check.mjs'), 'data/measure/day-2026-11-17.json', 'data/positions-2026-11-12T23-02-56-574Z.jsonl'],
  plain(['tools/dates-check.mjs'], { short: true }), { order: 5 }));
// The day's history files (build plan part 4): a recording through the fetcher's memory and files and back, names and
// keep times (midnight, the clock-change days), the page's reader and day-trains (offline, ~1 s; 2026-11-22).
add(check('history-check', [...depsOf('tools/history-check.mjs'), 'data/positions-2026-11-19T22-28-02-750Z.jsonl', 'data/timetable-2026-11-19T22-28-02-750Z.jsonl'],
  plain(['tools/history-check.mjs'], { short: true })));
// A full round of tap files stays quick (the saved day of 17 Nov; ~5 s; 2026-11-22).
add(check('tap-round-check', [...depsOf('tools/tap-round-check.mjs'), 'data/measure/day-2026-11-17.json'],
  plain(['tools/tap-round-check.mjs'], { short: true })));
// Guard tools that nothing started (v1 review r9-9; in the check since 2026-12-05, each run alone first: all passed,
// 7 s at most). Offline, no browser, each skipped until a file it reads changes.
// What a page reads back from the fetcher's files is what Trafikverket sent: every train, every passing, nearly every
// position report, the rows unchanged (the core recordings through fetcher/state.mjs and fetcher/files.mjs; ~7 s).
const CORE_NAMES = LIST.slots.map(s => s.core).filter(Boolean);   // (as fetcher-check picks them)
add(check('fetcher-check', [...depsOf('tools/fetcher-check.mjs'), 'tools/recordings.json', ...CORE_NAMES.flatMap(n => [`data/positions-${n}.jsonl`, `data/timetable-${n}.jsonl`])],
  plain(['tools/fetcher-check.mjs'], { short: true })));
// The stops taken out of trains' plans (TODO 77), on the recording of 28 Nov (VR 2021 and 2023, Skövde taken out):
// kept, saved and written to the card file (deleted-check), and the way not known minute by minute as a passenger
// could have known it (way-check). Seconds. That recording is not in tools/recordings.json: without it way-check
// checks nothing (not run then) and deleted-check skips its third part, both said here.
const DETOUR = k => `data/${k}-2026-11-28T08-16-23-004Z.jsonl`;
add(check('deleted-check', [...depsOf('tools/deleted-check.mjs'), DETOUR('routes')], plain(['tools/deleted-check.mjs'], { short: true })));
if (existsSync(DETOUR('timetable'))) add(check('way-check', [...depsOf('tools/way-check.mjs'), DETOUR('timetable'), DETOUR('routes')], plain(['tools/way-check.mjs'], { short: true })));
else console.log(`note way-check not run: ${DETOUR('timetable')} is not here`);
if (!existsSync(DETOUR('routes'))) console.log(`note deleted-check runs without its third part (the card file of VR 2023): ${DETOUR('routes')} is not here`);
// The rule texts tools/deploy.mjs puts on the web host (the safety headers, https, the paused page, the count's
// folders), read with `deploy.mjs rules`: no settings file, no connection (v1 review r8-6; a second).
add(check('deploy-rules-check', depsOf('tools/deploy-rules-check.mjs'), plain(['tools/deploy-rules-check.mjs'], { short: true })));
// The planned-maintenance notice (src/notice.js, deploy.mjs notice; Max, 2026-12-09): when it shows, the command's times,
// the file's cache and the command's refusals. A second, offline.
add(check('notice-check', depsOf('tools/notice-check.mjs'), plain(['tools/notice-check.mjs'], { short: true })));
// The licence file the site and the app carry matches the libraries installed, and holds NOTICE whole (the launch plan's
// Phase 3, 2026-12-08; a second, offline).
add(check('licences-check', [...depsOf('tools/licences-check.mjs'), 'public/licences.txt', 'NOTICE', 'package.json', 'node_modules/.package-lock.json'],
  plain(['tools/licences-check.mjs'], { short: true })));
// The route worker gives the same path as the page's own search (TODO 77 c; 50 searches from the first core
// recording's timetable; ~6 s). src/path-worker.js is named here: src/path-async.js starts it by a URL, which the
// imports don't show.
const WORKER_TT = LIST.recordings.filter(x => x.role === 'core' && x.timetable).map(x => `data/timetable-${x.name}.jsonl`).find(f => existsSync(f));   // (as path-worker-check picks it)
add(check('path-worker-check', [...depsOf('tools/path-worker-check.mjs', 'src/path-worker.js'), 'tools/recordings.json', 'public/rail-net.json', 'public/stop-places.json', 'data/stations.json', ...(WORKER_TT ? [WORKER_TT] : [])],
  plain(['tools/path-worker-check.mjs'], { short: true })));
// Not in the check: tools/resume-check.mjs (back from the background) measures and prints, it has no pass or fail.

// The replays: each recording through the train code, its routes (none drawn straight across: tools/path-check.mjs,
// 0 of 73,368 pieces since 2026-11-14), and the open train's line following the train (tools/route-follow-check.mjs).
// One stamp for them all: they run, or are skipped, together.
const replayStamp = stampOf(REPLAY_FILES, `${replayExtra}; ${ENV}`);
const replayKey = `replay-${MODE}`;
const replaySkip = !ALL && stamps[replayKey]?.stamp === replayStamp;
const base = existsSync('tools/baseline.json') ? JSON.parse(readFileSync('tools/baseline.json', 'utf8')) : { about: '', recordings: {} };
let replayFailed = 0, replayLeft = 0;
const replayStart = Date.now();
const replayDone = (ok) => {
  if (!ok) replayFailed++;
  if (--replayLeft > 0) return;
  console.log((replayFailed ? `${replayFailed} replay checks failed` : `all ${recordings.length} ${MODE} recordings pass`) + ` (replay ${secs(Date.now() - replayStart)} s, ${AT_ONCE} at a time)`);
  if (REBASE) {
    base.about = 'Accepted replay numbers per recording (tools/check.mjs holds each recording to its own, with a margin). Written by node tools/check.mjs --rebaseline when a change is accepted; why goes in docs/movement.md.';
    writeFileSync('tools/baseline.json', JSON.stringify(base, null, 2) + '\n');
    console.log('baseline written: tools/baseline.json');
  } else if (!replayFailed && !FAILED_ONLY) saveStamp(replayKey, replayStamp);   // (--failed: only some recordings ran)
};
const replayJob = (name, run, order) => { if (!wanted(name, false, stamps[replayKey]?.stamp !== replayStamp)) return null; replayLeft++; return { name, order: lastTimes[name] ?? order, go: async () => { const t = Date.now(); let ok = false; try { ok = await run(); } catch (e) { console.log(`FAIL ${name}: ${e.message}`); } times.push([name, secs(Date.now() - t)]); if (!ok) failures.push(name); replayDone(ok); return ok; } }; };
if (replaySkip) skipped.push([`replay (${recordings.length} ${MODE} recordings, routes, line follows)`, stamps[replayKey].when]);
else for (const f of recordings) {
  const short = f.slice(10, 29), name = f.slice('positions-'.length, -'.jsonl'.length), mb = statSync(`data/${f}`).size / 1e6;
  const tt = `data/${f.replace('positions-', 'timetable-')}`;
  add(replayJob(`replay ${short}`, async () => {
    const out = await tool(['tools/motion-check.mjs', `data/${f}`, '--json']);
    let r;
    try { r = JSON.parse(lastLine(out.out)); } catch { console.log(`FAIL ${f}: the replay itself failed: ${out.out.split('\n')[0]}`); return false; }
    r.extraTurnBacks = r.turnBacks - r.truthTurnBacks;
    const b = base.recordings[name];
    // Own baseline: the must-be-0 rules and the track limit, then each number against its own accepted value.
    // A number that came back empty fails as "no measurement" unless it is one named as allowed to be empty for this
    // recording (tools/check-limits.mjs judge and MAY_BE_EMPTY; v1 review r9-7: an empty number was skipped here, so a
    // replay that measured nothing passed).
    const { bad, refuse } = judge(r, b, existsSync(tt));
    console.log(`${bad.length ? 'FAIL' : 'ok  '} ${f} (${r.minutes} min${r.routes ? `, ${r.routes} routes` : ''}${b ? ', own baseline' : ''}): ` +
      `frozen ${r.frozenPct} %, ${r.stopsPerMin} stops/min, 90 % within ${r.lag90S} s, through stops ${r.dwellThroughPct} %, track 99 % ${r.offTrack99M} m, ` +
      `grey ${r.greyPct} %, turn-backs ${r.turnBacks} (data ${r.truthTurnBacks}, unexplained ${r.unmatchedTurnBacks}), wrong way ${r.wrongWay}, past stop ${r.pastStop}, moved after standing ${r.movedAfterStanding}`);
    for (const [k, , why] of bad) console.log(`     ${why}${b ? '' : `: ${k} = ${r[k]}`}`);
    if (REBASE) {
      if (refuse) { console.log('     not rebaselined: a must-be-0 rule or the track limit fails, or a number came back empty'); return false; }
      const now = Object.fromEntries(Object.keys(MARGINS).map(k => [k, r[k]]));
      console.log(b ? `     baseline: ${Object.keys(MARGINS).filter(k => b[k] !== now[k]).map(k => `${k} ${b[k]} -> ${now[k]}`).join(', ') || 'unchanged'}` : '     baseline: first numbers');
      base.recordings[name] = { ...now, when: new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' }) };
      return true;   // rebaselining accepts the numbers as they are
    }
    return bad.length === 0;
  }, mb));
  if (existsSync(tt)) add(replayJob(`routes ${short}`, async () => {
    const out = await tool(['tools/path-check.mjs', tt, '--json']);
    try {
      const p = JSON.parse(lastLine(out.out));
      // (no piece looked at is no measurement, not "0 of 0, ok": the stations or the timetable's rows not read; r9-7)
      const none = !(p.pieces > 0) || !Number.isFinite(p.straight);
      console.log(`${p.straight || none ? 'FAIL' : 'ok  '} routes ${short}: ${p.straight} of ${p.pieces} pieces drawn straight (must be 0)${none ? ': no measurement, no piece of any route was looked at' : ''}`);
      return !p.straight && !none;
    } catch { console.log(`FAIL routes ${f}: ${out.out.split('\n')[0]}`); return false; }
  }, 5));
  // (only with its timetable, as "routes": route-follow-check reads it, and a recording with positions only, the
  // library's 2026-11-11T16-46-20, stopped --library with ENOENT; TODO 58)
  if (existsSync(tt)) add(replayJob(`line follows ${short}`, async () => {
    const out = await tool(['tools/route-follow-check.mjs', `data/${f}`, '--minutes', String(FOLLOW_MIN), '--json']);
    try {
      const p = JSON.parse(lastLine(out.out));
      const bad = p.onLine < FOLLOW_ON || p.flipsPerTrainHour > FOLLOW_FLIPS;
      console.log(`${bad ? 'FAIL' : 'ok  '} line follows ${short}: on its line ${p.onLine} % (min ${FOLLOW_ON}; the timetable's route alone ${p.onBase} %), flips back ${p.flipsPerTrainHour} a train-hour (max ${FOLLOW_FLIPS}), slowest update ${p.updateMsMax} ms`);
      return !bad;
    } catch { console.log(`FAIL line follows ${f}: ${out.out.split('\n')[0]}`); return false; }
  }, 60 + mb));
}
// Max's screenshots of 19 Nov 23:26 (trains beside their painted route): 2576 and 2277 stay on their line in the
// recording made just after (on main before: 2576 17 m beside it). Seconds.
const FOLLOW_CASE = 'data/positions-2026-11-19T22-28-02-750Z.jsonl';
// (its timetable and saved routes in the stamp too: route-follow-check reads them beside the positions; r9-6)
if (existsSync(FOLLOW_CASE)) add(check('case 2576/2277', [...REPLAY_FILES, ...['positions', 'timetable', 'routes'].map(k => FOLLOW_CASE.replace('positions-', `${k}-`))], async () => {
  const r = await tool(['tools/route-follow-check.mjs', FOLLOW_CASE, '--train', '2576,2277', '--min-on', '99.9', '--max-flips', '0']);
  const line = r.out.split('\n').find(l => l.includes('on its line')) ?? '';
  console.log(`${r.status === 0 ? 'ok  ' : 'FAIL'} case 2576/2277 on their line (19 Nov 23:28):${line.split(':').slice(1).join(':')}`);
  if (r.status !== 0) console.log(r.out);
  return r.status === 0;
}, { order: 5 }));
else console.log(`note case 2576/2277 skipped: ${FOLLOW_CASE} is not here`);

// Seconds each, so always run: the cases (tools/recordings.json; one marked knownFailing shows but doesn't fail),
// trips split over several numbers (src/trip.js), the way-finding on a tiny made-up network (src/rail-net.js).
add(check('cases', null, plain(['tools/cases.mjs'])));
add(check('split-check', null, plain(['tools/split-check.mjs'])));
add(check('net-check', null, plain(['tools/net-check.mjs'])));
// The guessed way between two stops against the places the trains really passed (13 recordings' routes; ~15 s).
add(check('corridor-check', [...depsOf('tools/corridor-check.mjs'), 'public/rail-net.json', 'data/stations.json'],
  plain(['tools/corridor-check.mjs'], { short: true })));
// The public page's file reader and its boards against a pretend site (Codex's beta review, batch 1): files asked
// again after a 404, nothing held up by a stalled file, few requests with home down, none hidden, an unknown format
// not read, the board cut after the gone trains, the text protector.
add(check('files-check', depsOf('tools/files-check.mjs'), plain(['tools/files-check.mjs']), { order: 50 }));
// The boards end to end: a saved day through the fetcher's own board files and the page's reader (batch 2): every
// board full at 4, 12 and 40 rows, read 25 minutes after its file.
add(check('board-check', [...depsOf('tools/board-check.mjs'), ...SAVED_DAYS], plain(['tools/board-check.mjs']), { order: 70 }));
// The timetable stream through a 20-minute Trafikverket outage on a fast clock (batch 2).
add(check('outage-check', depsOf('tools/outage-check.mjs'), plain(['tools/outage-check.mjs']), { order: 15 }));
// The Linux PC's sparat command on a pretend Linux (batch 2): update, a damaged package or a wrong fingerprint refused
// with nothing touched, a version that won't start rolled back, back and forth, status.
add(check('linux-update-check', [...depsOf('tools/linux-update-check.mjs', 'tools/pack-linux.mjs'), ...filesIn('linux'), 'package.json', 'package-lock.json'],
  plain(['tools/linux-update-check.mjs']), { order: 10 }));

// The file formats (TODO 37; HARD RULE, 2026-11-18): a fetcher replaying the rush hour into its files on this
// computer (started at once: some kinds are made only minutes in, arrivals-add after ~5), then format-check --strict
// --wait (every kind made, readable, nothing removed or changed; with the key from .env it also asks stations,
// disruptions, stats and arrivals; without it only types are checked) and the released readers reading today's
// files (format-read-check, made-up rows).
const HAS_KEY = existsSync('.env') && /^\s*(VITE_)?TRV_KEY\s*=\s*\S/m.test(readFileSync('.env', 'utf8'));
let fetcher = null, fetcherPort = 0;
const startFetcher = async () => {
  if (fetcher) return;
  fetcherPort = await freePort();
  fetcher = spawn(process.execPath, ['fetcher/main.mjs', '--env', '.env', '--replay', RUSH_HOUR, '--serve', String(fetcherPort), '--minutes', '60'], { stdio: 'ignore' });
};
const FORMAT_FILES = [...FETCHER_FILES, ...depsOf('tools/format-check.mjs', 'tools/format-read-check.mjs'), 'tools/file-formats.json', '.env'];
const formatJob = check('file formats', FORMAT_FILES, async () => {
  const fmt = await tool(['tools/format-check.mjs', '--files', `http://localhost:${fetcherPort}/`, '--wait', '420', ...(HAS_KEY ? ['--strict'] : [])]);
  console.log(fmt.out);
  const read = await tool(['tools/format-read-check.mjs']);
  console.log(read.out);
  // (exit 2 is "no live file": the fetcher made nothing, a crash at start; it passed and was stamped; the code review of 2026-11-28)
  return fmt.status === 0 && read.status === 0;
}, { wait: true });
// The site's files too (the code running on the Linux PC; tap files only there): the site not answering is a note.
add(check('site formats', null, async () => {
  const fmt = await tool(['tools/format-check.mjs', '--files', 'https://data.xn--sprat-nra.app/']);
  console.log(fmt.status === 2 ? `note ${fmt.out}` : fmt.out);
  return fmt.status !== 1;
}));

// The screens, in a phone-sized headless browser on the page (each tool's header says what it covers). Not run when
// the page doesn't answer, which is said and doesn't fail the check, for quick runs; in a release it fails.
const pageUp = await fetch(PAGE, { signal: AbortSignal.timeout(5000) }).then(r => r.ok, () => false);
// The page must be this folder's, started with today's settings and libraries (vite.config.js /__sparat; 2026-12-03,
// the test review: the screens could pass on another folder's page, or on a server started before a change to them,
// and be stamped for this folder). A wrong page fails the check: its screens can't be trusted. The browser's version
// goes into the screens' stamps: an Edge update runs them again, and says so.
let pageWrong = null;
if (pageUp) {
  const who = await fetch(new URL('__sparat', PAGE), { signal: AbortSignal.timeout(5000) }).then(r => (r.ok ? r.json() : null), () => null).catch(() => null);
  const norm = p => String(p).replace(/\\/g, '/').toLowerCase(), here = norm(realpathSync(process.cwd()));
  if (!who?.root) pageWrong = `the page at ${PAGE} doesn't say which folder it serves (a server started before 2026-12-03's vite.config.js): restart it (npm run dev)`;
  else if (norm(who.root) !== here) pageWrong = `the page at ${PAGE} serves ${who.root}, not this folder (${here}): PAGE= this folder's page`;
  else if (who.config !== sha('vite.config.js') || who.libs !== sha('node_modules/.package-lock.json')) pageWrong = `the page at ${PAGE} was started before vite.config.js or the libraries changed: restart it (npm run dev)`;
  if (!pageWrong) {
    const b = await launch();
    SCREEN_ENV = `browser ${await b.version()}`;
    await b.close();
    const was = Object.values(stamps).map(x => x.browser).find(Boolean);
    if (was && was !== SCREEN_ENV) console.log(`note the browser changed (${was} -> ${SCREEN_ENV}): the screens run again`);
  }
}
const SCREENS = [
  ['screens', 'tools/ui-check.mjs', 70],                 // start, a tap, groups, search, a setting, models, stats, the card
  ['abroad', 'tools/abroad-check.mjs', 95],              // trains to and from abroad: the card's row and the map's leg
  ['debug', 'tools/debug-check.mjs', 15],                // Settings → Debug hidden until switched on
  // (two guard tools that nothing started, each run alone first and passed; the review before version 1, r9-9,
  // 2026-12-05. The third, tools/back-check.mjs (the app's back button), is not here: alone it stopped at its step "the
  // trains lit after back", "No element found for selector: #sheet .lg-p.t-ontime": it looks for the lateness colours on
  // Home, and they are on Filter's page (src/home.js); the tool's step is to be repaired first)
  ['about', 'tools/about-check.mjs', 29],                // About: the bug mail, the Ko-fi link; the map credit shown, clear of the buttons, fading
  ['view', 'tools/view-check.mjs', 81],                  // #view out of the address, the start at the middle of Sweden; a setting out of the address after back; back after a reload
  ['groups', 'tools/group-check.mjs', 30],               // a tap in a "N trains" group lists the group
  ['dots moving', 'tools/dots-check.mjs', 75],           // a moving map sends its dots as a still one, none late, each within a pixel (2026-12-01)
  ['label side', 'tools/label-side-check.mjs', 40],      // the open train's label keeps its side in the map's move call (2026-12-01)
  ['light', 'tools/light-check.mjs', 50],                 // close in the trains on their own canvas: the same picture, the map drawn far less (2026-12-01)
  ['disruptions', 'tools/disruption-check.mjs', 14],     // problems vs rail work, list and map (live data)
  ['scrollbars', 'tools/scroll-check.mjs', 55],          // room for the scrollbar in every scrolling area
  ['live pill', 'tools/pill-check.mjs', 13],             // every state one short line, both languages
  ['screens 1120', 'tools/screens-check.mjs', 65, true], // Max's notes of 2026-11-20 (alone: it measures moves mid-glide; with four at a time they missed, 2026-11-23)
  ['splash', 'tools/splash-check.mjs', 30, true],        // the start screen's logo on its own thread (alone: frame times; 2026-11-21 beside another check its longest pause hit the 80 ms limit)
  ['animations', 'tools/ui-motion-check.mjs', 53, true],  // buttons, numbers, rows, signs, the menu (alone: animations mid-flight)
  ['stats and board', 'tools/stats-board-check.mjs', 40], // Max's notes of 2026-11-21: Statistik's loading, dimming, company pages, the board's search (live)
  ['card moves', 'tools/sheet-moves-check.mjs', 35, true], // every card moves in one go, no bounce (Max, 2026-11-21; alone: frame by frame)
  ['ideas', 'tools/ideas-check.mjs', 90],                 // My trains, the change, why standing, share, peek, you seem to be on, a #train= link, the shop window (2026-11-23)
  ['pc', 'tools/pc-check.mjs', 20],                      // a computer's screen and mouse: the map always drags (Max's PC notes, 2026-11-23)
  ['taps', 'tools/tap-check.mjs', 45],
  ['late taps', 'tools/late-tap-check.mjs', 46, true],   // a tap at the end of a move does its thing (Max's phone, 2026-11-29; alone: taps timed to a move)                   // the tap rules: one map tap always does something, trains and stations open at once, Show only stays (Max, 2026-11-23)
  ['filter pills', 'tools/filter-pills-check.mjs', 25],    // two filters, two pills, each × its own (Max, 2026-11-24)
  ['home icons', 'tools/home-icons-check.mjs', 25],        // an icon before every card's title on Home, its number and colour (Max's pick A, 2026-11-25)
  ['page motion', 'tools/page-motion-check.mjs', 40, true], // pages sideways, no fade; Calmer 4/3 as long (Max, 2026-11-24; alone: it reads pages mid-slide)
  ['ui sweep', 'tools/ui-sweep.mjs', 600, true, true],   // every sheet transition frame by frame, the paths Max used, empty room, the menu's place (before main only, as CLAUDE.md says: --round holds it back; it had no flag, so it ran in every round; the code review of 2026-11-28)
];
const screenJobs = [];
if (pageWrong) {
  console.log(`FAIL the screens not run: ${pageWrong}`);
  failed++;
} else if (!pageUp) {
  console.log(`note the screens not checked: no page answering at ${PAGE} (start npm run dev)`);
  if (process.env.SPARAT_RELEASE) { console.log('FAIL the screens were not checked (no dev page answering): a release needs them'); failed++; }
} else {
  for (const [name, file, order, alone, beforeMain] of SCREENS) screenJobs.push(check(name, [...PAGE_FILES, ...depsOf(file)], plain([file]), { order, alone, beforeMain, screen: true }));
  // The day's ribbon on a recording's history files and a replaying fetcher of its own, the scale slider and the sun's
  // line (build plan parts 2, 4, 5; 2026-11-23).
  screenJobs.push(check('the day', [...PAGE_FILES, ...FETCHER_FILES, ...depsOf('tools/day-check.mjs', 'tools/history-files.mjs')],
    plain(['tools/day-check.mjs']), { order: 60, screen: true }));
  // The same screens on the page reading the fetcher's files (public-plan step 3) on a fetcher of their own, 75 s
  // into its replay, as the old check had it: later in that replay the test can fail by itself (2026-11-21: at about
  // 7 min a tap on 2513 opens Stockholm C's board; TODO B), so the moment is kept fixed. Its wait holds one of the two.
  screenJobs.push(check('screens on files', [...PAGE_FILES, ...FETCHER_FILES, ...depsOf('tools/ui-check.mjs')], async () => {
    const port = await freePort();
    const own = spawn(process.execPath, ['fetcher/main.mjs', '--env', '.env', '--replay', RUSH_HOUR, '--serve', String(port), '--minutes', '8'], { stdio: 'ignore' });
    try {
      await new Promise(r => setTimeout(r, 75000));
      return await plain(['tools/ui-check.mjs', '--files', `http://localhost:${port}/`])();
    } finally { own.kill(); }
  }, { order: 1000, screen: true }));   // first: its minute of waiting overlaps the replays' start
}
for (const j of screenJobs) add(j);

// ---------- go ----------
if (formatJob) await startFetcher();
const queue = jobs.filter(j => !j.wait && !j.alone).sort((a, b) => b.order - a.order), alone = jobs.filter(j => j.alone);
console.log(`checking: ${queue.length + alone.length + (formatJob ? 1 : 0)} checks (${alone.length} of them alone at the end), ${AT_ONCE} at a time${skipped.length ? `; skipped, nothing they read has changed since they passed: ${skipped.map(([n]) => n).join(', ')}` : ''}${ALL ? ' (all: --full or a release)' : ''}`);
// (the alone ones wait for the file formats too, and its fetcher stops first: it replayed the rush hour beside them to
// the end, and the splash's longest pause hit 90 ms on the check before main of 2026-12-01, 10 ms run on its own)
const formatRun = formatJob?.go().finally(() => { fetcher?.kill(); fetcher = null; });
await (async () => {
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (queue.length) await queue.shift().go(); }));
  await formatRun;
  for (const j of alone) await j.go();
})();
fetcher?.kill();

// (each check's time kept for the next run's order)
{ const now = existsSync(TIMES) ? JSON.parse(readFileSync(TIMES, 'utf8')) : {}; for (const [n, t] of times) now[n] = t; writeFileSync(`${TIMES}.${process.pid}.tmp`, JSON.stringify(now, null, 1)); renameSync(`${TIMES}.${process.pid}.tmp`, TIMES); }
times.sort((a, b) => b[1] - a[1]);
console.log(`\ntimes: ${times.map(([n, s]) => `${n} ${s} s`).join(', ')}`);
if (skipped.length) console.log(`skipped (unchanged since they passed): ${skipped.map(([n, w]) => `${n} (${w})`).join(', ')}; --full runs them anyway`);
// (the failure log: what isn't judged yet, and the last two weeks by cause)
if (existsSync(FAILLOG)) {
  const rows = readFileSync(FAILLOG, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const open = rows.filter(r => !r.cause), recent = rows.filter(r => Date.now() - Date.parse(r.when) < 14 * 864e5 && r.cause);
  const by = c => recent.filter(r => r.cause === c).length;
  if (open.length) console.log(`failures not judged yet (node tools/check-cause.mjs <check> real|test|busy "<what>"): ${[...new Set(open.map(r => r.check))].join(', ')}`);
  if (recent.length) console.log(`failures of the last two weeks by cause: real ${by('real')}, the check's own fault ${by('test')}, a busy PC ${by('busy')}`);
}
// (partial: passed, with parts the live data didn't allow now; a release names them so nobody takes them as checked)
if (partial.length) console.log(`partly checked (passed; these parts not, for want of live data now${RELEASE ? '; the release goes on, these parts unchecked' : ''}):`
  + partial.map(([n, ls]) => `\n  ${n}: ${ls.join(' | ')}`).join(''));
if (unchecked.length) console.log(`not checked (the tool had nothing to check with; not stamped${RELEASE ? '; a release fails them' : ''}): ${unchecked.join(', ')}`);
if (held.length) console.log(`not run this time: ${held.map(([n, w]) => `${n} (${w})`).join(', ')}; a plain node tools/check.mjs runs them`);
const total = failures.length + failed;
// What failed, for --failed next time (per folder; written by a plain, --round or --failed run, not by a release).
// A release's run leaves only its partly checked list there (`release`, beside what --failed reads, which stays):
// tools/release.mjs reads it and shows the list itself before it goes on (TODO 114: it was seen only here, far up in
// the release's output).
{
  const now = existsSync(LAST) ? JSON.parse(readFileSync(LAST, 'utf8')) : {};
  if (RELEASE) now[process.cwd()] = { ...now[process.cwd()], release: { at: new Date().toISOString(), partial } };
  else now[process.cwd()] = { failed: failed ? [...failures, PLAIN_RUN] : failures, when: new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Stockholm' }).slice(0, 16) };
  // (the temporary file named per run, as the stamps': two working folders share data/, TODO 56)
  writeFileSync(`${LAST}.${process.pid}.tmp`, JSON.stringify(now, null, 1));
  renameSync(`${LAST}.${process.pid}.tmp`, LAST);
}
// (the last line says what it stands for, v1 review r9-8: after --failed it was a plain "check ok" while every other
// check whose files the fix had changed was held back, one line up; the branch was then merged as checked. The exit
// code stays 0: --failed reruns only what failed, the plain check before main runs the rest)
const heldChanged = held.filter(([, , changed]) => changed).length;
console.log(total ? `check FAILED: ${[...failures, ...(failed ? [`${failed} recording or page problem(s) above`] : [])].join(', ')} (${secs(Date.now() - T0)} s)`
  : held.length ? `check ok ONLY for what ran (${secs(Date.now() - T0)} s): ${held.length} check(s) were not run${heldChanged ? `, ${heldChanged} of them read files changed since they last passed` : ''}: they wait for the plain node tools/check.mjs`
  : `check ok (${secs(Date.now() - T0)} s)`);
process.exit(total ? 1 : 0);
