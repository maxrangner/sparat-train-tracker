// Puts the public page online (public-plan step 7) into its own address's folder on one.com, over SFTP.
// Run: node tools/deploy.mjs <what> --env <settings file>     (e.g. --env D:/dev/sparat-site.env)
//   tiles   the newest data/map/sweden-<date>.pmtiles into tiles/ (skipped when it is there with the same size);
//           temporary files an earlier broken upload left in tiles/ are removed first
//   page   builds the public page for SITE_URL (tools/build-public.mjs: no key, the key search) and uploads it: every
//           new or changed file first, index.html last, so a page being opened never mixes versions; files the new
//           page no longer has are kept a day (pages already open may still ask for them), then deleted
//   all     tiles, page
//   mark    only makes sure the folder is claimed and data/ holds the fetcher's marker (.sparat-data); nothing else
//   list    what is on the site
//   pause   take it down fast, nothing deleted (soft launch, 2026-12-03): every address answers a short "paused" page
//           (503, paused.html); the test pages in dev/ and dev-light/ too. A page run refuses while paused.
//   resume  undo pause: the normal rules back, the site as it was within seconds
//   remove  undo: everything in the folder, the fetcher's data/ too; the address shows one.com's placeholder again.
//           Stop the fetcher first (it writes into data/ on an open connection); its marker goes last, so a remove
//           that stops halfway can be run again. Without --sub only with --yes <the site's address> (SITE_URL) typed out
//   rules   only prints the rule texts (the .htaccess files) as JSON: no --env, no settings read, no connection
//           (tools/deploy-rules-check.mjs reads them)
// Options: only --env, --sub, --yes (`--sub dev` or `--sub=dev`); an unknown one or one without its value stops the
// run before anything is read or sent.
// --sub dev|dev-light (with page, list, remove, pause, resume): a test page in the site's folder dev/ (Max, 2026-11-24: the redesign at
//   sparat.rangner.com/dev/ "to test it away from home"): built for /dev/, it reads the site's own data/ and tiles/;
//   page writes and deletes only inside dev/, remove deletes only dev/. The site's own page leaves dev/ alone.
// Settings: the fetcher's (SFTP_HOST, SFTP_PORT, SFTP_USER, SFTP_PASS, SFTP_HOSTKEY) plus SITE_DIR (the address's
// folder on one.com, e.g. /webroots/4506cfb2) and SITE_URL (e.g. https://sparat.rangner.com).
// No key and no script ever goes to one.com (2026-11-17, Max: the tap script ask.php and its key file were taken off
// one.com; taps come from the fetcher's files instead, public plan phase B): put() refuses any .php file and anything
// under api/, with one exception: count/i.php, the viewer count (Max, 2026-11-23: "Why not PHP? Why not build
// ourself?"), which holds no secret and only adds a line to its day file (count/days/, closed to the web).
// No viewer's browser asks Trafikverket anything: since plan step 4 (2026-11-17) taps come from the fetcher's files too.
// Safety: it writes and deletes only inside SITE_DIR, and never in data/ (the fetcher's) except on remove. The first
// run needs the folder empty (data/ allowed) and leaves a marker (.sparat-site); later runs refuse a folder without
// it, so a wrong SITE_DIR (rangner.com's own folder, say) is never written to.
// What was uploaded is remembered in data/site/<folder>.json (a file's fingerprint; when it left the page).
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { join, posix, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import ssh2 from 'ssh2';

// --- Three pieces the run's safety rests on, kept apart from the run so that tools/deploy-rules-check.mjs can try
// them against a pretend web host: imported, this file reads no settings and connects nowhere (MAIN below). ---

// A file uploaded whole under a temporary name goes into place over the one that is there (put; the map file:
// mapIntoTiles below). `call` is the run's own: call(<SFTP request>, ...arguments), a promise. Until 2026-12-05 a
// refused posix rename was answered by
// deleting the file in place and then renaming: with the line dropping between the two, the site was left without
// its index.html (v1 review, Codex's point 6). Now, in this order:
//  1. posix rename (OpenSSH's own request): the host swaps the files in one step; a reader gets the old or the new.
//  2. the plain rename, straight over the file in place: a host that takes that swaps in one step too, and it is
//     all a new file needs. (one.com refused a plain rename over a file when measured, 2026-11-15, docs/data.md;
//     whether it takes the posix rename was never looked at, so on one.com a changed file may well go by 3.)
//  3. only when the host refuses both: the file in place is moved aside, not deleted (<name>.old-<pid>-<n>.tmp),
//     and the new one renamed in, the two requests sent right after each other, without waiting for the first
//     answer: a line that drops once they have left can't come between them. If the rename fails it is tried once
//     more; if it fails again the file that was moved aside is renamed back and the run stops with the error.
// What holds: in 1 and 2 the real name is never without a file. In 3 it is without one for the moment between the
// host's two steps, and a file is never deleted before the new one is in place. What does not: in 3, a line cut
// in the instant between the two requests leaving, or a host that goes down between its two steps, leaves the real
// name empty; the old file then lies beside it under its .old- name, and the next `page` run uploads the file again.
let asides = 0;
export async function intoPlace(call, tmp, to) {
  try { await call('ext_openssh_rename', tmp, to); return; } catch { /* the host has no such request, or refuses it: 2 */ }
  try { await call('rename', tmp, to); return; } catch { /* the host won't rename over a file (or the line is down: 3 then fails too, nothing moved) */ }
  const aside = `${to}.old-${process.pid}-${++asides}.tmp`;
  const [moved, placed] = await Promise.allSettled([call('rename', to, aside), call('rename', tmp, to)]);
  let err = placed.status === 'rejected' ? placed.reason : null;
  if (err) { try { await call('rename', tmp, to); err = null; } catch (e) { err = e; } }
  if (!err) {
    if (moved.status === 'fulfilled') { try { await call('unlink', aside); } catch { /* left beside it; a .tmp name is never taken for a page file */ } }
    return;
  }
  if (moved.status !== 'fulfilled') throw new Error(`${to}: the new file could not be put in place (${err.message}); the one that was there is untouched`);
  try { await call('rename', aside, to); }
  catch (e) { throw new Error(`${to}: the new file could not be put in place (${err.message}) and the one that was there could not be put back (${e.message}): it lies in ${aside}, the new one in ${tmp}. Run the same command again (it uploads this file anew); if the name is still empty, rename one of the two back by hand`); }
  try { await call('unlink', tmp); } catch { /* left; a .tmp name is never taken for a page file */ }
  throw new Error(`${to}: the new file could not be put in place (${err.message}); the one that was there is back in place`);
}

// The map file into tiles/ (the run's tiles() hands it its own pieces; the rules check a pretend host's). Until
// 2026-12-05 a map of the same name and another size was deleted in place and the new one then renamed in, the
// fault intoPlace was made for (the line dropping between the two: no map on the site), and the temporary file
// of an upload that broke (hundreds of MB) stayed in tiles/ for good. Now, in this order:
//  1. what an earlier broken run left in `dir` is removed: only names this tool makes itself (LEFT: the map's or
//     the rules' name + .up-<pid>.tmp, an upload; + .old-<pid>-<n>.tmp, a file intoPlace moved aside), only files
//     straight in `dir`, every path through `inside`. A file moved aside whose real name holds no file is kept (it
//     is the only copy on the host) until the new file is in place (4). Two tiles runs at once are not meant:
//     the second would take the first's upload for a leftover (the first then stops, the file in place untouched).
//  2. the folder's rules (`rules`), which also makes the folder on a first run;
//  3. skipped when the file is there with the same size, as before;
//  4. uploaded whole under a temporary name (`send`), then intoPlace: what holds and what does not is said there.
// A run that breaks in 4 leaves its temporary file; the next run starts at 1.
const LEFT = /^(sweden-\d{4}-\d\d-\d\d\.pmtiles|\.htaccess)\.(up-\d+|old-\d+-\d+)\.tmp$/;
export async function mapIntoTiles({ call, inside, dir, name, size, rules, send, say }) {
  const orNone = async asked => { try { return await asked; } catch (e) { if (e.code === 2) return null; throw e; } };   // only "no such file" is "not there"
  const names = ((await orNone(call('readdir', inside(dir)))) ?? []).filter(e => !e.longname.startsWith('d')).map(e => e.filename);
  const kept = [];
  let removed = 0;
  for (const f of names) {
    const m = LEFT.exec(f);
    if (!m) continue;
    if (m[2].startsWith('old-') && !names.includes(m[1])) { kept.push(f); continue; }
    if ((await orNone(call('unlink', inside(`${dir}/${f}`)))) !== null) removed++;
  }
  if (removed) say(`tiles: ${removed} temporary file${removed === 1 ? '' : 's'} left by an earlier broken run removed`);
  await rules();
  const to = inside(`${dir}/${name}`), tmp = inside(`${to}.up-${process.pid}.tmp`);
  const there = await orNone(call('stat', to));
  if (there?.size === size) { say(`tiles: ${name} is there (${(size / 1e6).toFixed(0)} MB)`); return; }
  say(`tiles: uploading ${name} (${(size / 1e6).toFixed(0)} MB)…`);
  const t = Date.now();
  await send(tmp);
  await intoPlace(call, tmp, to);
  for (const f of kept) if (f.startsWith(`${name}.old-`)) { try { await call('unlink', inside(`${dir}/${f}`)); } catch { /* left; the next run takes it */ } }
  say(`tiles: ${name} uploaded in ${((Date.now() - t) / 1000).toFixed(0)} s`);
}

// Which files on the host the new page no longer has, and what becomes of each: kept until a day after it left the
// page (pages already open may still ask for it), then deleted. record.gone holds when each left. inPage: the new
// page's files (a Set); onHost: the files on the host that may be judged at all (page() leaves out the site's own
// folders and temporary files before asking). A file that is in the page again loses its stamp (v1 review r7-11:
// it kept it when it came back unchanged, so the next time it left, the old stamp, more than a day old, had it
// deleted in that same run, under pages opened minutes before). Returns { drop, wait }: to delete now, and kept.
const KEPT_MS = 24 * 3600e3;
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

// The run itself: only when this file is the script that was started (`node tools/deploy.mjs ...`: by hand, by
// tools/release.mjs, by the rules check), told by the started script's name as tools/key-search.mjs does; imported
// (tools/deploy-rules-check.mjs, for the three functions above), nothing below runs. (Not indented: the run was the
// whole file until 2026-12-05.)
if (basename(process.argv[1] ?? '').toLowerCase() === 'deploy.mjs') {
const ROOT = fileURLToPath(new URL('..', import.meta.url));
// The options, read before anything else (2026-12-04, v1 review r7-4, Max: all ticked): until then only the exact word
// was looked for and anything else ignored, so `--sub=dev`, `--sbu dev` or `--sub` with its value forgotten acted on
// the whole real site, `remove` too. Now: only --env, --sub and --yes, each once and with its value (`--sub dev` and
// `--sub=dev` both work); any other word stops the run here, before the settings are read or one.com is reached.
const USAGE = 'node tools/deploy.mjs tiles|page|all|mark|list|pause|resume|remove --env <settings file> [--sub dev|dev-light] [--yes <the site\'s address>, for remove without --sub]';
const stop = s => { console.log(`deploy: ${s}\n${USAGE}`); process.exit(2); };
const what = process.argv[2];
const opts = {};
for (let i = 3; i < process.argv.length; i++) {
  const a = process.argv[i], m = /^--([a-z-]+)(=(.*))?$/.exec(a);
  if (!m) stop(`"${a}" is not an option`);
  if (!['env', 'sub', 'yes'].includes(m[1])) stop(`unknown option --${m[1]}`);
  if (m[1] in opts) stop(`--${m[1]} is given twice`);
  const v = m[2] !== undefined ? m[3] : process.argv[++i];
  if (v === undefined || v === '' || v.startsWith('-')) stop(`--${m[1]} has no value`);
  opts[m[1]] = v;
}
const arg = n => opts[n];
const SUBS = ['dev', 'dev-light'];   // test pages in a folder of the site (--sub); the site's own page never touches them
// (dev-light: the lighter drawing tried beside /dev, Max 2026-12-01: "I don't want this to mess with the others")
const SUB = arg('sub');
if (!['tiles', 'page', 'all', 'mark', 'list', 'pause', 'resume', 'remove', 'rules'].includes(what)) stop(`"${what ?? ''}" is not something it does`);
if (SUB !== undefined && (!SUBS.includes(SUB) || !['page', 'list', 'remove', 'pause', 'resume'].includes(what))) {
  stop(`--sub takes ${SUBS.join(', ')}, with page, list, remove, pause or resume`);
}
// --yes: only for remove without --sub (the whole real site), and there it must be typed (checked against SITE_URL below).
if (arg('yes') !== undefined && (what !== 'remove' || SUB !== undefined)) stop('--yes goes only with remove without --sub');
const MARK = '.sparat-site';
const DATA_MARK = '.sparat-data';   // the fetcher's folder marker (fetcher/upload.mjs MARK)
const PAUSED_PAGE = 'paused.html';   // what every address answers while paused (pause)
const OURS = new Set(['data', 'api', 'tiles', 'count', MARK, PAUSED_PAGE, ...SUBS]);   // never part of the page's own files

// Cache rules. Root: the page itself is asked again every visit (a new version shows at once); the few named files
// beside it are kept an hour. assets/: built names change with their content, so they are kept a year. map/, glyphs/,
// fonts/: an hour. tiles/: the map file (a new map gets a new name) a week; pieces must reach the phone byte-exact
// (no-gzip); any site may read it (the apps, later). Plain http goes to https.
// Four safety headers on every answer, errors and redirects too ("always"), in the root's rules and in the paused
// rules that replace them; the folders below inherit them (none sets one of the four itself). 2026-12-05, v1 review
// r8-6: none was set. Https remembered a year, for this address only (no includeSubDomains, no preload: it is a
// subdomain of the owner's other site); a file is only what its type says; another site gets the address's origin and
// no more; the page can't be shown inside another site's frame. No Content-Security-Policy yet.
// tools/deploy-rules-check.mjs holds them.
const HT_SAFE = `Header always set Strict-Transport-Security "max-age=31536000"
Header always set X-Content-Type-Options "nosniff"
Header always set Referrer-Policy "strict-origin-when-cross-origin"
Header always set X-Frame-Options "SAMEORIGIN"`;
const HT_ROOT = `# Spårat's page (tools/deploy.mjs, public-plan step 7)
Options -Indexes
DirectoryIndex index.html
RewriteEngine On
RewriteCond %{HTTPS} !=on
RewriteCond %{HTTP:X-Forwarded-Proto} !=https
RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [R=301,L]
<Files ".sparat-site">
Require all denied
</Files>
<IfModule mod_headers.c>
# Not listed by search engines (not announced, public-plan step 9); the chats' link previews may still read the page
Header always set X-Robots-Tag "noindex, nofollow"
${HT_SAFE}
<FilesMatch "^(index\\.html)?$">
Header set Cache-Control "no-cache"
</FilesMatch>
<FilesMatch "^(sweden-mask\\.json|stop-places\\.json|rail-[a-z-]+\\.(json|geojson)|robots\\.txt)$">
Header set Cache-Control "public, max-age=3600"
</FilesMatch>
</IfModule>
`;
const HT_HOUR = `# Spårat (tools/deploy.mjs): kept an hour\n<IfModule mod_headers.c>\nHeader set Cache-Control "public, max-age=3600"\n</IfModule>\n`;
const HT_ASSETS = `# Spårat (tools/deploy.mjs): built files, their names change with their content: kept a year\n<IfModule mod_headers.c>\nHeader set Cache-Control "public, max-age=31536000, immutable"\n</IfModule>\n`;
const HT_TILES = `# Spårat's map file (tools/deploy.mjs): read in pieces, kept a week, never repacked, any site may read
SetEnvIf Request_URI "\\.pmtiles$" no-gzip=1
<IfModule mod_headers.c>
Header always set Access-Control-Allow-Origin "*"
Header always set Access-Control-Expose-Headers "Content-Length, Content-Range, ETag"
<FilesMatch "\\.pmtiles$">
Header always set Cache-Control "public, max-age=604800"
</FilesMatch>
</IfModule>
`;
// The viewer count's folder (2026-11-23): count/i.php from the project; its day files in count/days/, closed to the web.
const COUNT_PHP = 'count/i.php';
const HT_COUNT = `# Spårat's viewer count (tools/deploy.mjs, count/i.php): no listing, never cached
Options -Indexes
<IfModule mod_headers.c>
Header always set Cache-Control "no-store"
</IfModule>
`;
const HT_DAYS = `# Spårat's viewer count: the day files are read only by the fetcher over SFTP
Require all denied
`;
// Paused (pause; undo: resume). Every address answers 503 with paused.html, the folders below included (data/, tiles/
// and count/ have no rules of their own, so these apply there; dev/ and dev-light/ have their own and get this too).
// 503 says "for now": search engines and caches keep nothing of it.
const HT_PAUSED = `# Spårat is PAUSED (tools/deploy.mjs pause; undo: node tools/deploy.mjs resume)
Options -Indexes
ErrorDocument 503 /${PAUSED_PAGE}
RewriteEngine On
RewriteCond %{HTTPS} !=on
RewriteCond %{HTTP:X-Forwarded-Proto} !=https
RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [R=301,L]
RewriteRule ^${PAUSED_PAGE.replace('.', '\\.')}$ - [L]
RewriteRule ^ - [R=503,L]
<Files ".sparat-site">
Require all denied
</Files>
<IfModule mod_headers.c>
Header always set Cache-Control "no-store"
Header always set Retry-After "3600"
${HT_SAFE}
</IfModule>
`;
const PAUSED_HTML = `<!doctype html>
<html lang="sv"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Spårat</title>
<style>html,body{height:100%;margin:0}body{display:flex;align-items:center;justify-content:center;background:#f4f5fa;
color:#2b2f45;font:18px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;text-align:center;padding:24px;box-sizing:border-box}
h1{font-size:28px;margin:0 0 12px}p{margin:4px 0}.en{color:#6b7090}
@media (prefers-color-scheme:dark){body{background:#15172a;color:#e6e8f5}.en{color:#9a9fc0}}</style></head>
<body><div><h1>Spårat</h1><p>Spårat är pausat just nu.</p><p class="en" lang="en">Spårat is paused for now.</p></div></body></html>
`;
// Search engines are kept off by noindex (HT_ROOT, the page's meta), not here: a chat's link preview reader that obeys
// robots.txt must reach the page and its picture (2026-12-03). The heavy folders stay shut to every reader.
const ROBOTS = '# Spårat is not announced yet (public-plan step 9): not listed (noindex).\nUser-agent: *\nDisallow: /data/\nDisallow: /tiles/\nDisallow: /count/\n';

// rules: the rule texts as JSON, for tools/deploy-rules-check.mjs. It stops here: no settings read, nothing sent.
if (what === 'rules') {
  if (Object.keys(opts).length) stop('rules takes no options');
  console.log(JSON.stringify({ root: HT_ROOT, paused: HT_PAUSED, hour: HT_HOUR, assets: HT_ASSETS, tiles: HT_TILES, count: HT_COUNT, days: HT_DAYS }));
  process.exit(0);
}
// The settings (read only now, after the rule texts, so `rules` needs none; the options above were checked first).
const envPath = arg('env');
if (!envPath) stop('--env <settings file> is missing');
let envText;
try { envText = readFileSync(envPath, 'utf8'); } catch (e) { console.log(`deploy: can't read the settings file ${envPath}: ${e.message}`); process.exit(2); }
const cfg = Object.fromEntries(envText.split(/\r?\n/).filter(l => /^[A-Z_]+=/.test(l))
  .map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
for (const k of ['SFTP_HOST', 'SFTP_USER', 'SFTP_PASS', 'SFTP_HOSTKEY', 'SITE_DIR', 'SITE_URL'])
  if (!cfg[k]) { console.log(`${envPath} has no ${k}`); process.exit(2); }
const SITE = cfg.SITE_DIR.replace(/\/$/, '');
const URL_ = cfg.SITE_URL.replace(/\/$/, '');
if (!/^\/webroots\/[0-9a-z]+$/.test(SITE)) { console.log(`SITE_DIR must be a one.com address folder like /webroots/4506cfb2 (got ${SITE})`); process.exit(2); }
// remove without --sub deletes the whole site (page, data/, the map file, the count's days): only with its address typed.
if (what === 'remove' && SUB === undefined && arg('yes')?.replace(/\/$/, '') !== URL_) {
  console.log(`deploy: remove without --sub deletes EVERYTHING at ${URL_} (the page, data/, the map file, the count's days).`
    + `${arg('yes') !== undefined ? ` --yes ${arg('yes')} is not that address.` : ''}\nIf that is meant, type:\n`
    + `node tools/deploy.mjs remove --env ${envPath} --yes ${URL_}\n(only a test page: --sub dev or --sub dev-light instead)`);
  process.exit(2);
}

const sha = b => createHash('sha256').update(b).digest('hex');
const mapFiles = () => readdirSync(join(ROOT, 'data/map')).filter(f => /^sweden-\d{4}-\d\d-\d\d\.pmtiles$/.test(f)).sort();
const recordPath = join(ROOT, 'data/site', SITE.split('/').pop() + (SUB ? `-${SUB}` : '') + '.json');
const HOME = SUB ? `${SITE}/${SUB}` : SITE;   // where this run's page lives
const PAGE_URL = SUB ? `${URL_}/${SUB}/` : `${URL_}/`;
const record = existsSync(recordPath) ? JSON.parse(readFileSync(recordPath, 'utf8')) : { files: {}, gone: {} };
const saveRecord = () => { mkdirSync(join(ROOT, 'data/site'), { recursive: true }); writeFileSync(recordPath, JSON.stringify(record, null, 1)); };
const log = s => console.log(`${new Date().toLocaleTimeString('sv-SE')} ${s}`);

// --- SFTP ---
const pins = cfg.SFTP_HOSTKEY.split(',').map(s => s.trim().replace(/^SHA256:/, '').replace(/=+$/, ''));
const conn = new ssh2.Client();
const sftp = await new Promise((res, rej) => {
  conn.on('ready', () => conn.sftp((e, s) => (e ? rej(e) : res(s)))).on('error', rej);
  conn.connect({ host: cfg.SFTP_HOST, port: Number(cfg.SFTP_PORT ?? 22), username: cfg.SFTP_USER, password: cfg.SFTP_PASS, readyTimeout: 30000,
    hostVerifier: k => pins.includes(createHash('sha256').update(k).digest('base64').replace(/=+$/, '')) });
});
const call = (fn, ...a) => new Promise((res, rej) => sftp[fn](...a, (e, v) => (e ? rej(e) : res(v))));
const inside = p => { const n = posix.normalize(p); if (n !== SITE && !n.startsWith(SITE + '/')) throw new Error('outside the site folder: ' + p); return n; };
// Only "no such file" (SFTP code 2) counts as missing or empty; any other error stops the run, so a folder that
// can't be read is never taken for an empty one (Codex's review, 2026-11-17).
const stat = async p => { try { return await call('stat', inside(p)); } catch (e) { if (e.code === 2) return null; throw e; } };
const readdir = async p => { try { return await call('readdir', inside(p)); } catch (e) { if (e.code === 2) return []; throw e; } };
const made = new Set();
async function mkdirs(dir) {
  let at = SITE;
  for (const part of posix.relative(SITE, inside(dir)).split('/').filter(Boolean)) {
    at += '/' + part;
    if (made.has(at)) continue;
    if (!(await stat(at))) await call('mkdir', at);
    made.add(at);
  }
}
// A whole file under a temporary name, then into place: a reader never gets half a file, and the file in place is
// never deleted to make room (intoPlace, at the top).
async function put(rel, buf) {
  if ((/\.(php|phtml|phar)$/i.test(rel) && rel !== COUNT_PHP) || rel.split('/')[0] === 'api') throw new Error(`refusing ${rel}: no scripts and nothing under api/ on one.com`);
  const to = inside(`${SITE}/${rel}`), tmp = `${to}.up-${process.pid}.tmp`;
  await mkdirs(posix.dirname(to));
  await call('writeFile', tmp, buf);
  await intoPlace(call, tmp, to);
}
// Everything under p but the names in keep (in p itself). A folder something still writes into (the fetcher's data/) is
// emptied again, a few times, before giving up.
async function rmTree(p, keep = []) {
  for (const e of await readdir(p)) {
    const full = `${p}/${e.filename}`;
    if (keep.includes(e.filename)) continue;
    if (!e.longname.startsWith('d')) { try { await call('unlink', inside(full)); } catch (err) { if (err.code !== 2) throw err; } continue; }
    for (let i = 1; ; i++) {
      await rmTree(full);
      try { await call('rmdir', inside(full)); break; } catch (err) {
        if (err.code === 2) break;
        if (i >= 5) throw new Error(`${full} keeps getting new files (the fetcher? stop it first): ${err.message}`);
      }
    }
  }
}
// pause / resume: the rules of the site's folder (or --sub's) swapped; with no --sub the test pages' folders too.
async function setPaused(on) {
  if (on) await put(PAUSED_PAGE, PAUSED_HTML);   // (the error page is asked from the root, also for --sub)
  const homes = SUB ? [HOME] : [SITE, ...SUBS.map(s => `${SITE}/${s}`)];
  for (const h of homes) {
    if (h !== SITE && !(await stat(h))) continue;
    await put(posix.relative(SITE, `${h}/.htaccess`) || '.htaccess', on ? HT_PAUSED : HT_ROOT);
    log(`${on ? 'paused' : 'resumed'}: ${URL_}${h.slice(SITE.length)}/`);
  }
}
async function walkRemote(p, out = []) {
  for (const e of await readdir(p)) {
    const full = `${p}/${e.filename}`;
    if (e.longname.startsWith('d')) await walkRemote(full, out); else out.push({ path: full, size: e.attrs.size, mtime: e.attrs.mtime });
  }
  return out;
}

// The folder must be ours (the marker), or empty (data/ allowed) on the first run. Every run also makes sure the
// fetcher's folder data/ holds its own marker (.sparat-data): the fetcher writes only where it finds it
// (fetcher/upload.mjs; plan to beta step 1, 2026-11-17).
async function claim() {
  if (SUB) {   // a test page: only in a folder already Spårat's
    if (!(await stat(`${SITE}/${MARK}`))) throw new Error(`${SITE} has no ${MARK}: not Spårat's, refusing`);
    return;
  }
  const names = (await readdir(SITE)).map(e => e.filename);
  if (names.includes(MARK)) return markData();
  const other = names.filter(n => n !== 'data');
  if (other.length) throw new Error(`${SITE} is not Spårat's (no ${MARK}) and not empty (${other.slice(0, 5).join(', ')}): refusing`);
  await put(MARK, `Spårat's site folder (tools/deploy.mjs). ${URL_}\n`);
  await put('.htaccess', HT_ROOT);
  log(`claimed ${SITE} (${MARK})`);
  await markData();
}
async function markData() {
  if (await stat(`${SITE}/data/${DATA_MARK}`)) return;
  await put(`data/${DATA_MARK}`, `Spårat's data folder: the fetcher writes only here (fetcher/upload.mjs). ${URL_}/data/
`);
  log(`marked ${SITE}/data (${DATA_MARK})`);
}

async function tiles() {
  const name = mapFiles().at(-1);
  if (!name) throw new Error('no data/map/sweden-<date>.pmtiles (node tools/map-file.mjs cut)');
  const file = join(ROOT, 'data/map', name);
  // (mapIntoTiles, at the top: an earlier broken run's leftovers out, the rules, the skip, the upload into place)
  await mapIntoTiles({ call, inside, dir: `${SITE}/tiles`, name, size: statSync(file).size, say: log,
    rules: () => put('tiles/.htaccess', HT_TILES),
    send: tmp => call('fastPut', file, inside(tmp), { concurrency: 16, chunkSize: 1 << 17 }) });
}

// Only "no such file" answers "not paused"; any other read error stops the run (2026-12-04, v1 review r7-4: it answered
// false, and the page run then overwrote the paused rules: the site open again).
async function paused() {
  let b;
  try { b = await call('readFile', inside(`${HOME}/.htaccess`)); }
  catch (e) { if (e.code === 2) return false; throw new Error(`can't read ${HOME}/.htaccess to see whether it is paused: ${e.message}`); }
  return b.toString().includes('Spårat is PAUSED');
}
async function page() {
  if (await paused()) throw new Error(`${PAGE_URL} is paused: node tools/deploy.mjs resume${SUB ? ` --sub ${SUB}` : ''} first`);
  const name = mapFiles().at(-1);
  if (!name || (await stat(`${SITE}/tiles/${name}`))?.size !== statSync(join(ROOT, 'data/map', name)).size)
    throw new Error(`the map file ${name} is not on the site yet: run tiles first`);
  const b = spawnSync(process.execPath, ['tools/build-public.mjs', '--data', `${URL_}/data/`, '--map', `${URL_}/tiles/${name}`, '--site', PAGE_URL,
    ...(SUB ? ['--base', `/${SUB}/`] : ['--count', `${URL_}/${COUNT_PHP}`])],
    { cwd: ROOT, stdio: 'inherit' });
  if (b.status !== 0) throw new Error('build:public failed (or the key search found the key): nothing uploaded');
  const dist = join(ROOT, 'dist-public');
  const files = new Map();
  (function walk(d, rel) {
    for (const n of readdirSync(d)) {
      const p = join(d, n), r = rel ? `${rel}/${n}` : n;
      if (statSync(p).isDirectory()) walk(p, r); else files.set(r, readFileSync(p));
    }
  })(dist, '');
  if (!files.has('index.html')) throw new Error('no index.html in dist-public');
  for (const top of files.keys()) if (OURS.has(top.split('/')[0])) throw new Error(`the build has ${top}, which would clash with the site's own folders`);
  if (!SUB) files.set('robots.txt', Buffer.from(ROBOTS));   // (the root's robots.txt keeps search engines off dev/ too)
  files.set('.htaccess', Buffer.from(HT_ROOT));
  files.set('assets/.htaccess', Buffer.from(HT_ASSETS));
  for (const d of ['map', 'glyphs', 'fonts']) if ([...files.keys()].some(k => k.startsWith(d + '/'))) files.set(`${d}/.htaccess`, Buffer.from(HT_HOUR));

  const remote = new Map((await walkRemote(HOME)).map(f => [posix.relative(HOME, f.path), f]));
  const pre = SUB ? `${SUB}/` : '';
  let sent = 0, kept = 0, bytes = 0;
  const order = [...files.keys()].filter(k => k !== 'index.html').concat('index.html');
  for (const rel of order) {
    const buf = files.get(rel), h = sha(buf);
    delete record.gone[rel];   // in the page (again), sent or unchanged: no "left the page" stamp (r7-11; leftThePage)
    if (rel !== 'index.html' && record.files[rel] === h && remote.get(rel)?.size === buf.length) { kept++; continue; }
    await put(pre + rel, buf);
    record.files[rel] = h;
    sent++; bytes += buf.length;
  }
  saveRecord();
  log(`page: ${sent} files uploaded (${(bytes / 1e6).toFixed(1)} MB), ${kept} unchanged; index.html last`);
  if (!SUB) await count();   // (a test page in a folder counts no viewers: its build has no count address)

  // Files the new page no longer has: kept a day after they left it, then deleted.
  const now = Date.now();
  const judged = [...remote.keys()].filter(rel => !((!SUB && OURS.has(rel.split('/')[0])) || rel.endsWith('.tmp')));
  const { drop, wait } = leftThePage(record, new Set(files.keys()), judged, now);
  let dropped = 0;
  for (const rel of drop) { await call('unlink', inside(`${HOME}/${rel}`)); delete record.gone[rel]; delete record.files[rel]; dropped++; }
  const waiting = wait.length;
  saveRecord();
  if (dropped || waiting) log(`page: ${dropped} old files deleted, ${waiting} kept until a day after they left the page`);
  log(`page: ${PAGE_URL}`);
}

// The viewer count: its folder's rules first (days/ closed before any day file can exist), then the PHP file.
async function count() {
  await put('count/days/.htaccess', HT_DAYS);
  await put('count/.htaccess', HT_COUNT);
  const php = readFileSync(join(ROOT, COUNT_PHP));
  if (record.files[COUNT_PHP] === sha(php) && (await stat(`${SITE}/${COUNT_PHP}`))) { log(`count: ${COUNT_PHP} unchanged`); return; }
  await put(COUNT_PHP, php);
  record.files[COUNT_PHP] = sha(php); saveRecord();
  log(`count: ${COUNT_PHP} uploaded`);
}

async function list() {
  const all = await walkRemote(HOME);
  const by = {};
  for (const f of all) { const top = posix.relative(HOME, f.path).split('/')[0]; (by[top] ??= { n: 0, b: 0 }); by[top].n++; by[top].b += f.size; }
  for (const [k, v] of Object.entries(by).sort()) console.log(`${k.padEnd(28)} ${String(v.n).padStart(5)} files ${(v.b / 1e6).toFixed(1).padStart(8)} MB`);
}

try {
  if (what === 'list') await list();
  else if (what === 'pause' || what === 'resume') {
    if (!(await stat(`${SITE}/${MARK}`))) throw new Error(`${SITE} has no ${MARK}: not Spårat's, refusing`);
    await setPaused(what === 'pause');
  } else if (what === 'remove') {
    if (!(await stat(`${SITE}/${MARK}`))) throw new Error(`${SITE} has no ${MARK}: not Spårat's, refusing`);
    if (SUB) {
      if (await stat(HOME)) { await rmTree(HOME); await call('rmdir', inside(HOME)); }
      record.files = {}; record.gone = {}; saveRecord();
      log(`removed ${HOME}; ${PAGE_URL} is gone, the site itself untouched`);
    } else {
      await rmTree(SITE, [MARK]);   // the marker last: a remove that stops halfway can be run again
      await call('unlink', inside(`${SITE}/${MARK}`));
      record.files = {}; record.gone = {}; saveRecord();
      log(`removed everything in ${SITE}; ${URL_} shows one.com's placeholder again`);
    }
  } else {
    await claim();
    if (what === 'tiles' || what === 'all') await tiles();
    if (what === 'page' || what === 'all') await page();
  }
} catch (e) { console.log('deploy: ' + e.message); process.exitCode = 1; }
conn.end();
}
