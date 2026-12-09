// Searches for our secrets and fails if one is found (public-plan step 3: "a search of the built page finds no key";
// plan to beta phase B, 2026-11-17: the search covers every secret and can't be skipped by mistake).
// The secrets: the Trafikverket key and the passwords, read from the settings files on this computer (settingsFiles below,
// or SECRET_FILES=<file>;<file> to name others). Every value in them counts as a secret unless its name is on the
// short list NOT_SECRET below (since 2026-12-05, v1 review r7-7: until then only names saying key, password, secret
// or token counted, so a key named, say, TRAFIKLAB_SWEDEN3_RT was never searched for). Nothing found to search for
// is a failure, never a pass. The secrets themselves are never printed, only their names.
// Run: node tools/key-search.mjs [folder]   a folder (default dist-public), every file in it
//      node tools/key-search.mjs --git      the files git tracks, as they are now on disk (tools/check.mjs)
//      node tools/key-search.mjs --staged   what is about to be committed (the pre-commit hook)
// Exit code 0: none found; 1: found; 2: nothing to search for, or the folder is missing (also a failure).
// Its rule can also be imported (since 2026-12-05; docs/kit/push.mjs and tools/build-public.mjs do, so there is one
// list of names and one way to read a settings file): NOT_SECRET, isSecretName, settingsIn, settingsFiles,
// projectSettingsFiles. Imported, nothing is read, searched or ended: the search runs only when this file is the
// script node was started with.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { execFileSync } from 'node:child_process';

// The project's .env, then the settings files kept beside the project folder (D:/dev here; one level up from any
// working folder of the project, so second working folders find them too).
// Also every other settings file Vite reads in the project folder (.env.local, .env.production, ...: a key put there
// was never searched for), not the examples git holds (.env.example).
// (Named from the folder node runs in, the project's: every caller starts there. projectSettingsFiles: the ones
// Vite may read into a build.)
export const projectSettingsFiles = () => ['.env', ...readdirSync('.').filter(n => /^\.env\../.test(n) && !/\.example$/.test(n) && statSync(n).isFile()).sort()];
export const settingsFiles = () => [...new Set([...projectSettingsFiles(), '../sparat-site.env', '../sparat-fetcher.env', '../sparat-monitor.env'])];

// The names that are NOT secrets, each one read in the code for what it holds: addresses the public page is built
// with or anyone may know (the site's, the files', the map's, the counter's; one.com's and the mail server's names),
// folders, ports, one.com's public host key, the monitor's local address of the fetcher (its usual values stand in
// monitor/main.mjs), an on/off switch and a time of day. A name not on this list is a secret, whatever it is called:
// a new harmless setting whose value stands in the code stops the search, by name, until it is added here.
// Not on it, on purpose: MONITOR_PING_URL (who knows that address can silence the outside warning), LINUX_HOST and
// the mail addresses (private, not for the public code).
export const NOT_SECRET = new Set(['VITE_DATA_URL', 'VITE_MAP_URL', 'VITE_COUNT_URL', 'VITE_NOTICE_URL', 'VITE_TILES_URL', 'COUNT_URL', 'SITE_URL', 'SITE_DIR',
  'SFTP_HOST', 'SFTP_PORT', 'SFTP_HOSTKEY', 'SFTP_DIR', 'MAIL_HOST', 'MAIL_PORT', 'MAIL_SECURE',
  'MONITOR_DATA_URL', 'MONITOR_DAY_DIR', 'MONITOR_PORT', 'MONITOR_FETCHER', 'MONITOR_SUMMARY_AT']);
export const isSecretName = name => !NOT_SECRET.has(String(name).toUpperCase());
// Every setting in a settings file's text, in order: [name, value], the value without its quotes.
export function settingsIn(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][\w]*)\s*=\s*(.*)$/.exec(line);
    if (m) out.push([m[1], m[2].trim().replace(/^['"]|['"]$/g, '')]);
  }
  return out;
}

// The search itself: only when this file is the script that was started (the commit hook, check.mjs,
// build-public.mjs, apk.mjs and pack-linux.mjs all start it as `node <path>/key-search.mjs ...`), not when it is
// imported. Told by the started script's file name, as tools/save-routes.mjs does: a wrong guess must never be a
// search that quietly did not run, and no importer is named key-search.mjs.
if (basename(process.argv[1] ?? '').toLowerCase() === 'key-search.mjs') {
const files = process.env.SECRET_FILES ? process.env.SECRET_FILES.split(';').filter(Boolean) : settingsFiles();
const secrets = [];   // [what, value]
const left = new Set();   // the names left out, said in the first line
for (const f of files) {
  if (!existsSync(f)) continue;
  for (const [name, v] of settingsIn(readFileSync(f, 'utf8'))) {
    if (!isSecretName(name)) { left.add(name); continue; }
    // (a value under 6 characters would be found everywhere: left out, as before)
    if (v.length >= 6 && !secrets.some(([, x]) => x === v)) secrets.push([`${name} (${f})`, v]);
  }
}
// Every kind of secret this computer holds must be known before "none found" means anything (Codex's review,
// 2026-11-17): the Trafikverket key and the one.com password always; the monitor's mail password when its file is here.
// What it can't promise: secrets it was never told about, or written in another form (encoded, split oddly).
// Since 2026-12-07 (docs/cloudflare-move.md) also Cloudflare's: the setup key and its S3 secret always (sparat-site.env),
// the guard's key, the count's secret.
const KINDS = [['the Trafikverket key', /TRV_KEY$/, true], ['the one.com password', /^SFTP_PASS$/, true], ['the mail password', /^MAIL_PASS$/, false],
  ['the Cloudflare setup key', /^CF_API_TOKEN$/, true], ['its R2 secret', /^R2_SECRET_ACCESS_KEY$/, true], ['the guard key', /^CF_GUARD_TOKEN$/, false],
  ['the count secret', /^COUNT_SECRET$/, false]];
const has = re => secrets.some(([what]) => re.test(what.split(' ')[0]));
const missing = KINDS.filter(([, re, must]) => must && !has(re)).map(([name]) => name);
if (missing.length) { console.log(`secret search FAILED: ${missing.join(' and ')} not found to search for (in ${files.join(', ')})`); process.exit(2); }
const more = [...new Set(secrets.map(([what]) => what.split(' ')[0]).filter(n => !KINDS.some(([, re]) => re.test(n))))];
console.log(`secret search: looking for ${KINDS.filter(([, re]) => has(re)).map(([name]) => name).join(', ')}`
  + (more.length ? `, and ${more.join(', ')}` : '') + (left.size ? ` (not secrets by their names: ${[...left].join(', ')})` : ''));

// A value is found whole, or (16 characters or longer) as its first or last 12 characters: a key cut in two by a
// build would still show. Compared as bytes (until 2026-12-05 as latin1 text: a password with å, ä or ö, two bytes
// each in a file, never matched; r7-7): the value as UTF-8, and as one byte a letter where that differs.
const bytesOf = p => { const u = Buffer.from(p, 'utf8'), l = Buffer.from(p, 'latin1'); return u.equals(l) ? [u] : [u, l]; };
const parts = secrets.map(([what, v]) => [what, (v.length >= 16 ? [v, v.slice(0, 12), v.slice(-12)] : [v]).flatMap(bytesOf)]);
const found = [];
let count = 0, bytes = 0;
function look(name, buf) {
  count++; bytes += buf.length;
  for (const [what, ps] of parts) if (ps.some(p => buf.includes(p))) found.push(`${what} in ${name}`);
}

const mode = process.argv[2] ?? 'dist-public';
let where;
if (mode === '--git' || mode === '--staged') {
  const git = args => execFileSync('git', args, { maxBuffer: 1 << 28 });
  const names = (mode === '--git' ? git(['ls-files', '-z']) : git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']))
    .toString('utf8').split('\0').filter(Boolean);
  for (const n of names) {
    if (mode === '--staged') look(n, git(['show', `:${n}`]));
    else if (existsSync(n) && statSync(n).isFile()) look(n, readFileSync(n));
  }
  where = mode === '--git' ? 'the files git tracks' : 'what is about to be committed';
} else {
  if (!existsSync(mode)) { console.log(`secret search FAILED: no folder ${mode}`); process.exit(2); }
  (function walk(d) {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p); else look(p, readFileSync(p));
    }
  })(mode);
  where = mode;
}
console.log(found.length ? `secret search FAILED: ${found.join(', ')}`
  : `secret search ok: none of ${secrets.length} secrets in ${count} files (${(bytes / 1e6).toFixed(1)} MB), ${where}`);
process.exit(found.length ? 1 : 0);
}
