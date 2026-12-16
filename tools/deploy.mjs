// Puts the public page online at spårat.app: into Cloudflare R2, bucket sparat (since 2026-12-07,
// docs/cloudflare-move.md step 4; until then a folder on one.com over SFTP, public-plan step 7).
// Run: node tools/deploy.mjs <what> --env <settings file>     (e.g. --env D:/dev/sparat-site.env)
//   page    builds the public page (tools/build-public.mjs: no key, the key search) for https://spårat.app/ and puts it
//           in the bucket: every new or changed file first, index.html last, so a page being opened never mixes
//           versions; files the new page no longer has are kept a day (pages already open may still ask for them),
//           then deleted. Refused while that part is paused, and until the map's tiles are in the bucket
//           (tiles/<date>/done.json, node tools/map-file.mjs tiles). Every page run keeps a copy of what it put up in
//           data/site/builds/<site|dev|dev-light>/<version>-<commit>/ (the newest 10 of each part, KEEP_BUILDS)
//   page --build <name>   the way back (launch plan Phase 3, 2026-12-08): puts a kept copy up again, nothing built,
//           in the same order and with the same day's grace for the files it no longer has; its map tiles must still be
//           in the bucket. A copy goes back only to the part it was built for (/dev's copies were built for /dev/)
//   builds  the kept copies of that part, newest first, and which one is online
//   mark    claims the buckets: the page's marker (.sparat-site, only into an empty bucket) and the paused page; the
//           data bucket's marker (.sparat-data: the fetcher writes only where it is) and its robots.txt; nothing else
//   list    what is in the bucket, by folder
//   pause   take it down fast, nothing deleted (soft launch, 2026-12-03): every address of that part shows a short
//           "paused" page (Cloudflare's URL rules, tools/cloudflare.mjs pause); without --sub the test pages too.
//           A page run refuses while paused
//   resume  undo pause
//   notice  planned maintenance (Max, 2026-12-09; src/notice.js): the site's notice.json, read by the page and the app
//           every 2 minutes: --at "22:00-23:00" (today), "tomorrow 22:00-23:00" or "2026-12-10 22:00-23:00", Swedish
//           time; --at off clears it; without --at it says what is set. The page shows it from 24 h before the start;
//           once the data stops after the start, no live trains and "live back in 1:12:05" (ticking); data back, it goes by
//           itself. --sub dev for /dev's own file; there --as ahead|down|late shows that look whatever the data does
//           (refused on the site). Each page run puts an empty one where there is none (a missing file is never kept
//           by Cloudflare: each viewer's ask would be an R2 read)
//   app     what the site tells installed apps (format-lock prep, 2026-12-16; src/app-notes.js), the app part of the
//           same notice.json: --min 0.16.0 (older apps say "Update Spårat"), --newest 0.17.0 (older ones show "A newer
//           Spårat is available", closable), --link https://… (where the update is; none: the site), --msg "text" or
//           --msg-sv / --msg-en (a closable message to every app); each "off" takes it away; without options it says
//           what is set. The maintenance part stays as it is, and `notice` keeps this part
//   remove  undo: with --sub only that test page. Without --sub everything: the page's bucket (the map's tiles too)
//           and the fetcher's data bucket, each marker last (a remove that stops halfway can be run again); stop the
//           fetcher first. Only with --yes <the site's address> (https://xn--sprat-nra.app) typed out
// Options: only --env, --sub, --yes, --build, --at, --as (`--sub dev` or `--sub=dev`); an unknown one or one without its value stops the
// run before anything is read or sent.
// --sub dev|dev-light (with page, list, remove, pause, resume): a test page in the site's folder dev/ (Max, 2026-11-24:
//   the redesign "to test it away from home"): built for /dev/, it reads the site's own data and tiles; page writes
//   and deletes only under dev/, remove deletes only dev/. The site's own page leaves dev/ alone.
// Settings: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY (the keys tools/cloudflare.mjs apply derived from the
// setup token: they open both buckets); pause, resume and the page's "paused?" look run tools/cloudflare.mjs (CF_API_TOKEN).
// No key and no script is ever put up: any .php, .phtml, .phar file and anything under api/ is refused.
// Each file's Cache-Control and Content-Type are set here (cacheControlFor, contentTypeFor: what one.com's .htaccess
// files said until 2026-12-07); Cloudflare's rules add the safety headers, https and the paused page
// (tools/cloudflare.mjs). An ending not in the list stops the run (a file would otherwise go up untyped).
// Safety: the bucket must hold the marker .sparat-site (put by mark, only into an empty bucket), so a wrong bucket is
// never written to; a run writes and deletes only its own page's names (never tiles/, the markers or the test pages'
// folders from the site's own run).
// What was put up is remembered in data/site/sparat{,-dev,-dev-light}.json (a file's fingerprint; when it left the page).
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync, mkdirSync, rmSync, cpSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTICE_FILE, parseWindow, NOTICE_AHEAD_MS } from '../src/notice.js';
import { isVersion, versionLess, appNotesOf, MSG_MAX } from '../src/app-notes.js';
const APP_OPTS = ['min', 'newest', 'link', 'msg', 'msg-sv', 'msg-en'];
import { hhmm, swedishDay } from '../src/clock.js';

// --- The pieces the run's safety rests on, kept apart from the run so that tools/deploy-rules-check.mjs can try them:
// imported, this file reads no settings and connects nowhere (the run below starts only as the started script). ---

export const SITE_URL = 'https://xn--sprat-nra.app';            // spårat.app (the page's bucket, sparat)
export const DATA_URL = 'https://data.xn--sprat-nra.app/';      // the fetcher's files (bucket sparat-data)
export const COUNT_URL = 'https://count.xn--sprat-nra.app/i';   // the viewer count (docs/cloudflare-move.md step 6)
export const SUBS = ['dev', 'dev-light'];   // test pages in a folder of the site (--sub); the site's own page never touches them
export const MARK = '.sparat-site';
export const PAUSED_PAGE = 'paused.html';
// Never part of the page's own files, never judged by its run: the map's tiles, the marker, the paused page, the test pages.
export const OURS = new Set(['tiles', MARK, PAUSED_PAGE, NOTICE_FILE, ...SUBS]);
// The page's own names at its top (and the test pages' under dev/, dev-light/): the only ones Cloudflare lets through to
// the bucket (2026-12-08, the review of the move: a made-up address cost an R2 read each; tools/cloudflare.mjs builds
// its rule from these). A page run refuses a build with a top-level name not here: add it, then run
// node tools/cloudflare.mjs apply, then the page.
export const PAGE_FILES = ['index.html', 'robots.txt', PAUSED_PAGE, 'rail-net.json', 'stop-places.json', 'sweden-mask.json', 'og.jpg',
  'apple-touch-icon.png', 'licences.txt', NOTICE_FILE];
export const PAGE_DIRS = ['assets', 'map', 'glyphs', 'fonts'];
export const pageNameOk = rel => (rel.includes('/') ? PAGE_DIRS.includes(rel.split('/')[0]) : PAGE_FILES.includes(rel));

// Cache-Control for a file of the page, by its path inside the page (dev/'s files as the site's): what one.com's
// .htaccess files said. The page itself is asked again every visit (a new version shows at once); the few named
// files beside it, robots.txt, map/, glyphs/ and fonts/ an hour; assets/ (built names change with their content) a
// year; the paused page never kept; anything else none (Cloudflare's cache rule then keeps it nowhere; a browser
// guesses, as before).
const HOUR = 'public, max-age=3600';
// The maintenance notice (src/notice.js): a minute, at Cloudflare too (its cache rule follows the file's own), so the
// pages asking every 2 minutes cost one R2 read a minute in all, and a change shows within about 3 minutes.
export const NOTICE_CACHE = 'public, max-age=60';
// The notice file's contents: { v, from, until, set, as, app } or { v, app } (no maintenance). as: only a test page's
// (--sub). app: what the site tells installed apps (src/app-notes.js; `deploy.mjs app`), kept whatever the notice does.
export const noticeJson = (w, at, as = null, app = null) => JSON.stringify({ v: 1, ...(w ? { from: w.from, until: w.until, set: at, ...(as ? { as } : {}) } : {}),
  ...(app && Object.keys(app).length ? { app } : {}) });
// The app part after `deploy.mjs app`'s options (each a value, or 'off' to take it away; missing: kept as it was).
// -> { app } or { error }.
export function appPartAfter(old, o) {
  const app = { ...(old && typeof old === 'object' && !Array.isArray(old) ? old : {}) };
  for (const [k, ok, say] of [['min', isVersion, 'a version like 0.16.0'], ['newest', isVersion, 'a version like 0.16.0'],
    ['link', s => /^https:\/\/[^\s"'<>]+$/.test(s) && s.length <= 300, 'an https:// address'], ['msg', s => s.length <= MSG_MAX, `at most ${MSG_MAX} characters`]]) {
    if (o[k] === undefined) continue;
    if (o[k] === 'off') { delete app[k]; continue; }
    if (!ok(o[k])) return { error: `--${k} ${o[k]}: not ${say}` };
    app[k] = o[k];
  }
  for (const [k, l] of [['msg-sv', 'sv'], ['msg-en', 'en']]) {
    if (o[k] === undefined) continue;
    const m = app.msg && typeof app.msg === 'object' ? { ...app.msg } : {};
    if (o[k] === 'off') delete m[l];
    else if (o[k].length > MSG_MAX) return { error: `--${k}: at most ${MSG_MAX} characters` };
    else m[l] = o[k];
    if (Object.keys(m).length) app.msg = m; else delete app.msg;
  }
  if (app.min && app.newest && versionLess(app.newest, app.min)) return { error: `--newest ${app.newest} is older than --min ${app.min}` };
  return { app };
}
export function cacheControlFor(rel) {
  const name = rel.split('/').pop(), top = rel.includes('/') ? rel.split('/')[0] : '';
  if (rel === PAUSED_PAGE) return 'no-store';
  if (rel === NOTICE_FILE) return NOTICE_CACHE;
  if (top === 'assets') return 'public, max-age=31536000, immutable';
  if (['map', 'glyphs', 'fonts'].includes(top)) return HOUR;
  if (name === 'index.html') return 'no-cache';
  if (!top && /^(sweden-mask\.json|stop-places\.json|rail-[a-z-]+\.(json|geojson)|robots\.txt)$/.test(name)) return HOUR;
  return null;
}
// Content-Type by ending; an ending not here: null (the run stops: a file would go up untyped).
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8',
  json: 'application/json', geojson: 'application/geo+json', webmanifest: 'application/manifest+json', txt: 'text/plain; charset=utf-8',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', ico: 'image/x-icon', gif: 'image/gif',
  woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', pbf: 'application/x-protobuf', wasm: 'application/wasm', xml: 'application/xml' };
export function contentTypeFor(rel) {
  const m = /\.([a-z0-9]+)$/i.exec(rel);
  return m ? TYPES[m[1].toLowerCase()] ?? null : null;
}
// No script and nothing under api/ ever goes up (2026-11-17, Max: the tap script and its key file were taken off
// one.com). -> the reason, or null.
export function refused(rel) {
  if (/\.(php\d?|phtml|phar)$/i.test(rel)) return `refusing ${rel}: no scripts on the site`;
  if (rel.split('/')[0] === 'api') return `refusing ${rel}: nothing under api/ on the site`;
  return null;
}

// Which files in the bucket the new page no longer has, and what becomes of each: kept until a day after it left the
// page (pages already open may still ask for it), then deleted. record.gone holds when each left. inPage: the new
// page's files (a Set); onHost: the files in the bucket that may be judged at all (page() leaves out OURS before
// asking). A file that is in the page again loses its stamp (v1 review r7-11: it kept it when it came back unchanged,
// so the next time it left, the old stamp, more than a day old, had it deleted in that same run, under pages opened
// minutes before). Returns { drop, wait }: to delete now, and kept.
export const KEPT_MS = 24 * 3600e3;
export const KEEP_BUILDS = 10;   // kept copies of the page per part (data/site/builds/), ~8 MB each
export function leftThePage(record, inPage, onHost, now) {
  for (const rel of inPage) delete record.gone[rel];
  const drop = [], wait = [];
  for (const rel of onHost) {
    if (inPage.has(rel)) continue;
    record.gone[rel] ??= now;
    (now - record.gone[rel] > KEPT_MS ? drop : wait).push(rel);
  }
  return { drop, wait };
}

// The paused page (pause): the rules show it for every address of a paused part (tools/cloudflare.mjs).
export const PAUSED_HTML = `<!doctype html>
<html lang="sv"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Spårat</title>
<style>html,body{height:100%;margin:0}body{display:flex;align-items:center;justify-content:center;background:#f4f5fa;
color:#2b2f45;font:18px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;text-align:center;padding:24px;box-sizing:border-box}
h1{font-size:28px;margin:0 0 12px}p{margin:4px 0}.en{color:#6b7090}
@media (prefers-color-scheme:dark){body{background:#15172a;color:#e6e8f5}.en{color:#9a9fc0}}</style></head>
<body><div><h1>Spårat</h1><p>Spårat är pausat just nu.</p><p class="en" lang="en">Spårat is paused for now.</p></div></body></html>
`;
// The site's page may be listed by search engines since 2026-12-14 (Max: searchable, "Beta" kept). /dev and /dev-light
// are kept off by noindex (Cloudflare's X-Robots-Tag, the test pages' meta), not here: a chat's link preview reader
// that obeys robots.txt must reach them (2026-12-03). The map's tiles stay shut to every reader; the data address is
// shut whole (its own robots.txt, put by mark).
export const ROBOTS = '# Spårat: the map\'s tiles are for the page, not for search engines.\nUser-agent: *\nDisallow: /tiles/\n';
export const DATA_ROBOTS = '# Spårat\'s data files: for the page, not for search engines.\nUser-agent: *\nDisallow: /\n';

// The run itself: only when this file is the script that was started (`node tools/deploy.mjs ...`: by hand, by
// tools/release.mjs), told by the started script's name as tools/key-search.mjs does; imported
// (tools/deploy-rules-check.mjs, tools/release.mjs), nothing below runs.
if (basename(process.argv[1] ?? '').toLowerCase() === 'deploy.mjs') {
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const { settingsIn } = await import('./key-search.mjs');
const { createR2, withTries, SITE_BUCKET, DATA_BUCKET } = await import('../fetcher/r2.mjs');
// The options, read before anything else (2026-12-04, v1 review r7-4: until then `--sub=dev`, `--sbu dev` or `--sub`
// with its value forgotten acted on the whole real site). Only --env, --sub and --yes, each once and with its value.
const USAGE = 'node tools/deploy.mjs page|builds|mark|list|pause|resume|notice|app|remove --env <settings file> [--sub dev|dev-light] [--build <kept copy>, with page] [--at "22:00-23:00"|off, with notice] [--as ahead|down|late, with notice --sub] [--min|--newest <version>|off, --link <https address>|off, --msg|--msg-sv|--msg-en "text"|off, with app] [--yes <the site\'s address>, for remove without --sub]';
const stop = s => { console.log(`deploy: ${s}\n${USAGE}`); process.exit(2); };
const what = process.argv[2];
const opts = {};
for (let i = 3; i < process.argv.length; i++) {
  const a = process.argv[i], m = /^--([a-z-]+)(=(.*))?$/.exec(a);
  if (!m) stop(`"${a}" is not an option`);
  if (!['env', 'sub', 'yes', 'build', 'at', 'as', ...APP_OPTS].includes(m[1])) stop(`unknown option --${m[1]}`);
  if (m[1] in opts) stop(`--${m[1]} is given twice`);
  const v = m[2] !== undefined ? m[3] : process.argv[++i];
  if (v === undefined || v === '' || (v.startsWith('-') && m[1] !== 'at')) stop(`--${m[1]} has no value`);
  opts[m[1]] = v;
}
const arg = n => opts[n];
const SUB = arg('sub');
// (tiles, all and rules went 2026-12-07: the map's tiles are put up by tools/map-file.mjs tiles, the rules by
// tools/cloudflare.mjs apply)
if (!['page', 'builds', 'mark', 'list', 'pause', 'resume', 'notice', 'app', 'remove'].includes(what)) stop(`"${what ?? ''}" is not something it does`);
if (SUB !== undefined && (!SUBS.includes(SUB) || !['page', 'builds', 'list', 'remove', 'pause', 'resume', 'notice', 'app'].includes(what))) {
  stop(`--sub takes ${SUBS.join(', ')}, with page, builds, list, remove, pause, resume, notice or app`);
}
if (APP_OPTS.some(k => arg(k) !== undefined) && what !== 'app') stop(`--${APP_OPTS.join(', --')} go only with app`);
// (checked before anything is read or sent)
const APP_CHECK = what === 'app' ? appPartAfter({}, Object.fromEntries(APP_OPTS.map(k => [k, arg(k)]))) : null;
if (APP_CHECK?.error) stop(`app: ${APP_CHECK.error}`);
if ((arg('at') !== undefined || arg('as') !== undefined) && what !== 'notice') stop('--at and --as go only with notice');
if (arg('as') !== undefined && (SUB === undefined || !['ahead', 'down', 'late'].includes(arg('as')))) stop('--as takes ahead, down or late, and only with --sub (a test page): the site shows what the data does');
if (arg('as') !== undefined && arg('at') === undefined) stop('--as needs --at (the times it shows)');
// (the time read before anything is read or sent: a wrong one stops the run here)
const WINDOW = what === 'notice' && arg('at') !== undefined && arg('at') !== 'off' ? parseWindow(arg('at'), Date.now()) : null;
if (WINDOW?.error) stop(`--at: ${WINDOW.error}`);
if (WINDOW && WINDOW.until <= Date.now()) stop(`--at ${arg('at')}: it is over already (ends ${swedishDay(WINDOW.until)} ${hhmm(WINDOW.until)})`);
if (WINDOW && WINDOW.from - Date.now() > 60 * 24 * 3600e3) stop(`--at ${arg('at')}: more than 60 days ahead`);
if (arg('build') !== undefined && what !== 'page') stop('--build goes only with page');
if (arg('build') !== undefined && !/^[0-9A-Za-z.+-]+$/.test(arg('build'))) stop(`--build ${arg('build')}: a kept copy's name, as builds lists it`);
if (arg('yes') !== undefined && (what !== 'remove' || SUB !== undefined)) stop('--yes goes only with remove without --sub');
const envPath = arg('env');
if (!envPath) stop('--env <settings file> is missing');
let envText;
try { envText = readFileSync(envPath, 'utf8'); } catch (e) { console.log(`deploy: can't read the settings file ${envPath}: ${e.message}`); process.exit(2); }
const cfg = Object.fromEntries(settingsIn(envText));
// remove without --sub deletes the whole site (page, tiles, the fetcher's files): only with its address typed.
if (what === 'remove' && SUB === undefined && arg('yes')?.replace(/\/$/, '') !== SITE_URL) {
  console.log(`deploy: remove without --sub deletes EVERYTHING at ${SITE_URL} (the page, the map's tiles, the fetcher's files).`
    + `${arg('yes') !== undefined ? ` --yes ${arg('yes')} is not that address.` : ''}\nIf that is meant, type:\n`
    + `node tools/deploy.mjs remove --env ${envPath} --yes ${SITE_URL}\n(only a test page: --sub dev or --sub dev-light instead)`);
  process.exit(2);
}
let page, data;
try { page = createR2(cfg, SITE_BUCKET); data = createR2(cfg, DATA_BUCKET); } catch (e) { console.log(`deploy: ${e.message} (${envPath})`); process.exit(2); }

const sha = b => createHash('sha256').update(b).digest('hex');
const log = s => console.log(`${new Date().toLocaleTimeString('sv-SE')} ${s}`);
const PRE = SUB ? `${SUB}/` : '';   // this run's page's names in the bucket
const PAGE_URL = `${SITE_URL}/${PRE}`;
const recordPath = join(ROOT, 'data/site', `sparat${SUB ? `-${SUB}` : ''}.json`);
const record = existsSync(recordPath) ? JSON.parse(readFileSync(recordPath, 'utf8')) : { files: {}, gone: {} };
const saveRecord = () => { mkdirSync(join(ROOT, 'data/site'), { recursive: true }); writeFileSync(recordPath, JSON.stringify(record, null, 1)); };
// The kept copies of this part's page (pageRun keeps each one it put up; page --build puts one back).
const BUILDS = join(ROOT, 'data/site/builds', SUB ?? 'site');
const keptBuilds = () => (existsSync(BUILDS) ? readdirSync(BUILDS) : [])
  .filter(n => existsSync(join(BUILDS, n, 'build.json')))
  .map(n => ({ name: n, ...JSON.parse(readFileSync(join(BUILDS, n, 'build.json'), 'utf8')) }))
  .sort((a, b) => b.at.localeCompare(a.at));
function keepBuild(dist, date) {
  const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const git = a => spawnSync('git', a, { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
  const commit = (git(['rev-parse', '--short', 'HEAD']) || 'unknown') + (git(['status', '--porcelain']) ? '+' : '');
  const name = `${version}-${commit}`, to = join(BUILDS, name);
  rmSync(to, { recursive: true, force: true });
  cpSync(dist, to, { recursive: true });
  writeFileSync(join(to, 'build.json'), JSON.stringify({ part: SUB ?? 'site', version, commit, tiles: date, at: new Date().toISOString() }, null, 1));
  for (const old of keptBuilds().filter(b => b.name !== name && b.name !== record.online).slice(KEEP_BUILDS - 2)) rmSync(join(BUILDS, old.name), { recursive: true, force: true });
  return name;
}
const mapDate = () => readdirSync(join(ROOT, 'data/map')).map(f => /^sweden-(\d{4}-\d\d-\d\d)\.pmtiles$/.exec(f)?.[1]).filter(Boolean).sort().at(-1);

// One file into the page's bucket, with its type and cache rule (the refusals first).
async function put(key, buf, rel = key) {
  const no = refused(rel);
  if (no) throw new Error(no);
  const type = contentTypeFor(rel);
  if (!type) throw new Error(`${rel}: no Content-Type for its ending (add it to TYPES in tools/deploy.mjs)`);
  const cc = cacheControlFor(rel);
  await withTries(() => page.put(key, buf, { 'Content-Type': type, ...(cc ? { 'Cache-Control': cc } : {}) }));
}
async function many(list, fn, at = 8) {
  const q = [...list];
  await Promise.all(Array.from({ length: Math.min(at, q.length) }, async () => { while (q.length) await fn(q.shift()); }));
}
const ours = async () => {
  if ((await withTries(() => page.head(MARK))).status !== 200) throw new Error(`the bucket ${SITE_BUCKET} has no ${MARK}: not Spårat's (node tools/deploy.mjs mark, into an empty bucket), refusing`);
};
// tools/cloudflare.mjs, started (it runs as a whole when started; its output shown).
function cloudflare(...a) {
  const r = spawnSync(process.execPath, ['tools/cloudflare.mjs', ...a, '--env', envPath], { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`tools/cloudflare.mjs ${a.join(' ')} failed: ${(r.stdout + r.stderr).trim().slice(-400)}`);
  return r.stdout;
}
// Paused parts, from Cloudflare's rules; a failed look stops the run (never taken for "not paused": v1 review r7-4).
function pausedParts() {
  const m = /^paused: (.*)$/m.exec(cloudflare('state'));
  if (!m) throw new Error('tools/cloudflare.mjs state did not say what is paused');
  return m[1] === 'nothing' ? [] : m[1].split(', ');
}

async function mark() {
  if ((await withTries(() => page.head(MARK))).status !== 200) {
    const there = (await withTries(() => page.list(''))).keys;
    if (there.length) throw new Error(`the bucket ${SITE_BUCKET} is not Spårat's (no ${MARK}) and not empty (${there.slice(0, 5).map(k => k.key).join(', ')}): refusing`);
    await withTries(() => page.put(MARK, '', { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }));
    log(`claimed ${SITE_BUCKET} (${MARK})`);
  }
  await put(PAUSED_PAGE, Buffer.from(PAUSED_HTML));
  if ((await withTries(() => data.head('.sparat-data'))).status !== 200) {
    await withTries(() => data.put('.sparat-data', '', { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }));
    log(`marked ${DATA_BUCKET} (.sparat-data)`);
  }
  await withTries(() => data.put('robots.txt', DATA_ROBOTS, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': HOUR }));
  log(`${SITE_BUCKET} and ${DATA_BUCKET} are Spårat's; the paused page and the data address's robots.txt are there`);
}

async function pageRun() {
  await ours();
  const part = SUB ?? 'site';
  if (pausedParts().includes(part)) throw new Error(`${PAGE_URL} is paused: node tools/deploy.mjs resume${SUB ? ` --sub ${SUB}` : ''} first`);
  const back = arg('build');   // the way back: a kept copy, nothing built
  let date, dist;
  if (back) {
    dist = join(BUILDS, back);
    if (!existsSync(join(dist, 'build.json'))) throw new Error(`no kept copy ${back} for ${PAGE_URL} (node tools/deploy.mjs builds${SUB ? ` --sub ${SUB}` : ''})`);
    const meta = JSON.parse(readFileSync(join(dist, 'build.json'), 'utf8'));
    if (meta.part !== (SUB ?? 'site')) throw new Error(`${back} was built for ${meta.part}, not ${SUB ?? 'site'}`);
    date = meta.tiles;
  } else {
    date = mapDate();
    if (!date) throw new Error('no data/map/sweden-<date>.pmtiles (node tools/map-file.mjs cut)');
  }
  if ((await withTries(() => page.head(`tiles/${date}/done.json`))).status !== 200) throw new Error(`the map's tiles of ${date} are not in the bucket${back ? '' : ' yet: node tools/map-file.mjs tiles first'}`);
  if (!back) {
    const b = spawnSync(process.execPath, ['tools/build-public.mjs', '--data', DATA_URL, '--tiles', `${SITE_URL}/tiles/${date}/{z}/{x}/{y}.pbf`, '--site', PAGE_URL,
      ...(SUB ? ['--base', `/${SUB}/`] : ['--count', COUNT_URL])], { cwd: ROOT, stdio: 'inherit' });
    if (b.status !== 0) throw new Error('build:public failed (or the key search found the key): nothing put up');
    dist = join(ROOT, 'dist-public');
  }
  const files = new Map();
  (function walk(d, rel) {
    for (const n of readdirSync(d)) {
      const p = join(d, n), r = rel ? `${rel}/${n}` : n;
      if (statSync(p).isDirectory()) walk(p, r); else files.set(r, readFileSync(p));
    }
  })(dist, '');
  files.delete('build.json');   // (a kept copy's own note)
  if (!files.has('index.html')) throw new Error(`no index.html in ${dist}`);
  for (const top of files.keys()) if (OURS.has(top.split('/')[0])) throw new Error(`the build has ${top}, which would clash with the site's own names`);
  for (const rel of files.keys()) if (!pageNameOk(rel)) throw new Error(`the build has ${rel}: Cloudflare's rule would refuse it (add it to PAGE_FILES or PAGE_DIRS in tools/deploy.mjs, then node tools/cloudflare.mjs apply)`);
  if (!SUB) files.set('robots.txt', Buffer.from(ROBOTS));   // (the root's robots.txt, for dev/ too)
  // Every file checked before the first goes up: a refused name or an unknown ending stops the run with nothing changed.
  for (const rel of files.keys()) { const no = refused(rel) ?? (contentTypeFor(rel) ? null : `${rel}: no Content-Type for its ending`); if (no) throw new Error(no); }

  // What the bucket holds of this page: the top level, then each folder but OURS (tiles/: hundreds of thousands).
  const top = await withTries(() => page.list(PRE, { delimiter: '/' }));
  const inBucket = new Map(top.keys.map(k => [k.key.slice(PRE.length), k.size]));
  for (const p of top.prefixes) {
    if (OURS.has(p.slice(PRE.length).replace(/\/$/, ''))) continue;
    for (const k of (await withTries(() => page.list(p))).keys) inBucket.set(k.key.slice(PRE.length), k.size);
  }
  let sent = 0, kept = 0, bytes = 0;
  const changed = [...files.keys()].filter(rel => {
    delete record.gone[rel];   // in the page (again), sent or unchanged: no "left the page" stamp (r7-11; leftThePage)
    const buf = files.get(rel);
    if (rel !== 'index.html' && record.files[rel] === sha(buf) && inBucket.get(rel) === buf.length) { kept++; return false; }
    return true;
  });
  const send = async rel => { const buf = files.get(rel); await put(PRE + rel, buf, rel); record.files[rel] = sha(buf); sent++; bytes += buf.length; };
  await many(changed.filter(rel => rel !== 'index.html'), send);
  saveRecord();
  await send('index.html');   // last: a page opened meanwhile still gets the old index.html and its old files
  if (!SUB) await put(PAUSED_PAGE, Buffer.from(PAUSED_HTML));
  if (!inBucket.has(NOTICE_FILE)) { await put(PRE + NOTICE_FILE, Buffer.from(noticeJson(null)), NOTICE_FILE); log(`page: an empty ${NOTICE_FILE} put up (none was there)`); }
  saveRecord();
  log(`page: ${sent} files put up (${(bytes / 1e6).toFixed(1)} MB), ${kept} unchanged; index.html last`);

  // Files the new page no longer has: kept a day after they left it, then deleted.
  const judged = [...inBucket.keys()].filter(rel => !OURS.has(rel.split('/')[0]));
  const { drop, wait } = leftThePage(record, new Set(files.keys()), judged, Date.now());
  await many(drop, async rel => { await withTries(() => page.del(PRE + rel)); delete record.gone[rel]; delete record.files[rel]; });
  saveRecord();
  if (drop.length || wait.length) log(`page: ${drop.length} old files deleted, ${wait.length} kept until a day after they left the page`);
  record.online = back ?? keepBuild(dist, date);
  saveRecord();
  log(`page: ${PAGE_URL} (${back ? 'the kept copy ' : 'kept as '}${record.online}; the way back: node tools/deploy.mjs builds${SUB ? ` --sub ${SUB}` : ''})`);
}

const parsed = (raw) => { try { return raw ? JSON.parse(raw) : null; } catch { return null; } };
// What the site tells installed apps (src/app-notes.js): set or shown; the maintenance part of the file kept as it is.
async function appRun() {
  const raw = await withTries(() => page.get(PRE + NOTICE_FILE)), old = parsed(raw) ?? { v: 1 };
  const say = (a) => {
    const n = appNotesOf({ app: a });
    if (!n) return 'nothing';
    const m = n.msg ? (typeof n.msg === 'string' ? `"${n.msg}"` : `sv "${n.msg.sv ?? ''}", en "${n.msg.en ?? ''}"`) : null;
    return [n.min && `older than ${n.min} must update`, n.newest && `older than ${n.newest} told of it`, `link ${n.link ?? '(the site)'}`, m && `message ${m}`].filter(Boolean).join('; ');
  };
  if (!APP_OPTS.some(k => arg(k) !== undefined)) { log(`apps are told (${PAGE_URL}${NOTICE_FILE}): ${say(old.app)}`); return; }
  const after = appPartAfter(old.app, Object.fromEntries(APP_OPTS.map(k => [k, arg(k)])));
  if (after.error) stop(`app: ${after.error}`);
  const body = { ...old, v: old.v ?? 1 };
  if (Object.keys(after.app).length) body.app = after.app; else delete body.app;
  await put(PRE + NOTICE_FILE, Buffer.from(JSON.stringify(body)), NOTICE_FILE);
  log(`apps are told (${PAGE_URL}${NOTICE_FILE}): ${say(after.app)}; open apps see it within about 3 minutes`);
}

// The maintenance notice (src/notice.js): set, cleared or shown.
async function noticeRun() {
  const when = t => `${swedishDay(t)} ${hhmm(t)}`;
  const say = (raw) => {
    let j = null;
    try { j = raw ? JSON.parse(raw) : null; } catch { j = null; }
    if (!raw) return 'none (no file yet: the next page run puts an empty one)';
    if (!Number.isFinite(j?.from)) return 'none';
    return `${when(j.from)} – ${when(j.until)} Swedish time, shown from ${when(j.from - NOTICE_AHEAD_MS)}${j.as ? `, shown as "${j.as}" whatever the data does` : ''}`;
  };
  const raw = await withTries(() => page.get(PRE + NOTICE_FILE));
  if (arg('at') === undefined) { log(`notice at ${PAGE_URL}${NOTICE_FILE}: ${say(raw)}`); return; }
  const body = noticeJson(WINDOW, Date.now(), arg('as') ?? null, parsed(raw)?.app ?? null);   // (the app part kept)
  await put(PRE + NOTICE_FILE, Buffer.from(body), NOTICE_FILE);
  log(`notice at ${PAGE_URL}${NOTICE_FILE}: ${say(body)}; open pages see it within about 3 minutes`);
}

async function list() {
  const { keys, prefixes } = await withTries(() => page.list(PRE, { delimiter: '/' }));
  const by = { '(top)': { n: keys.length, b: keys.reduce((s, k) => s + k.size, 0) } };
  for (const p of prefixes) {
    const top = p.slice(PRE.length).replace(/\/$/, '');
    if (top === 'tiles') {   // (hundreds of thousands: each tile date's done.json says how many)
      for (const d of (await withTries(() => page.list(p, { delimiter: '/' }))).prefixes) {
        const done = await withTries(() => page.get(`${d}done.json`));
        console.log(`${d.slice(PRE.length).padEnd(28)} ${done ? `${JSON.parse(done).tiles ?? '?'} tiles (done.json)` : 'not done (no done.json)'}`);
      }
      continue;
    }
    const l = (await withTries(() => page.list(p))).keys;
    by[top] = { n: l.length, b: l.reduce((s, k) => s + k.size, 0) };
  }
  for (const [k, v] of Object.entries(by).sort()) console.log(`${k.padEnd(28)} ${String(v.n).padStart(6)} files ${(v.b / 1e6).toFixed(1).padStart(8)} MB`);
}

function builds() {
  const kept = keptBuilds();
  if (!kept.length) { console.log(`no kept copies of ${PAGE_URL} yet (each page run keeps one)`); return; }
  for (const b of kept) console.log(`${b.name.padEnd(24)} ${b.at.slice(0, 16).replace('T', ' ')} UTC  tiles ${b.tiles}${b.name === record.online ? '  <- online' : ''}`);
  console.log(`put one back: node tools/deploy.mjs page --env ${envPath}${SUB ? ` --sub ${SUB}` : ''} --build <name>`);
}

async function removeAll(r2, prefix, mark) {
  const keys = (await withTries(() => r2.list(prefix))).keys.map(k => k.key).filter(k => k !== mark);
  if (keys.length) await withTries(() => r2.deleteMany(keys));
  if (mark) await withTries(() => r2.del(mark));   // the marker last: a remove that stops halfway can be run again
  return keys.length;
}

try {
  if (what === 'mark') await mark();
  else if (what === 'page') await pageRun();
  else if (what === 'builds') builds();
  else if (what === 'list') { await ours(); await list(); }
  else if (what === 'notice') { await ours(); await noticeRun(); }
  else if (what === 'app') { await ours(); await appRun(); }
  else if (what === 'pause' || what === 'resume') {
    await ours();
    if (what === 'pause') await put(PAUSED_PAGE, Buffer.from(PAUSED_HTML));
    for (const part of SUB ? [SUB] : ['site', ...SUBS]) process.stdout.write(cloudflare(what, part));
    log(`${what === 'pause' ? 'paused' : 'resumed'}: ${PAGE_URL}${SUB ? '' : ' (and the test pages)'}; within seconds`);
  } else if (what === 'remove') {
    await ours();
    if (SUB) {
      const n = await removeAll(page, PRE, null);
      record.files = {}; record.gone = {}; saveRecord();
      log(`removed ${n} files under ${PRE}; ${PAGE_URL} is gone, the site itself untouched`);
    } else {
      // (both buckets must be Spårat's before anything is deleted: 2026-12-08, the review of the move; until then only
      // the page's marker was looked at, and the data bucket was emptied whatever it was)
      if ((await withTries(() => data.head('.sparat-data'))).status !== 200) throw new Error(`the bucket ${DATA_BUCKET} has no .sparat-data: not Spårat's, nothing deleted`);
      const d = await removeAll(data, '', '.sparat-data');
      const n = await removeAll(page, '', MARK);
      record.files = {}; record.gone = {}; saveRecord();
      log(`removed everything: ${n} files from ${SITE_BUCKET}, ${d} from ${DATA_BUCKET}, both markers last; ${SITE_URL} answers 404`);
    }
  }
} catch (e) { console.log('deploy: ' + e.message); process.exitCode = 1; }
}
