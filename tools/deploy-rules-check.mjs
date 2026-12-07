// What tools/deploy.mjs puts up and how, without connecting anywhere (since 2026-12-07 for R2, docs/cloudflare-move.md
// step 4; until then the .htaccess rule texts for one.com, v1 review r8-6, and the SFTP pieces intoPlace and
// mapIntoTiles, which R2's whole-or-nothing PUT made unneeded).
// Holds: every file of the built page (dist-public) gets a Content-Type and the Cache-Control one.com's rules gave it
// (the page no-cache, assets/ a year, map/ glyphs/ fonts/ and the named files an hour, the paused page never kept);
// an unknown ending gets none (the run stops on it); no script and nothing under api/ goes up; the site's own names
// (tiles/, the marker, the paused page, the test pages) are never part of a page; a file that left the page and came
// back has no old "left" stamp (r7-11); the commands that went (rules, tiles, all) and wrong options stop the run
// before anything is read or sent, and remove without the address typed stops before R2 is reached. Importing
// deploy.mjs reads no settings and connects nowhere (it runs only as the started script).
// Run: node tools/deploy-rules-check.mjs     exit code 0: all hold; 1: one failed. A few seconds, offline.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { cacheControlFor, contentTypeFor, refused, leftThePage, OURS, ROBOTS, DATA_ROBOTS, SITE_URL, DATA_URL } from './deploy.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
let failed = 0;
const ok = (c, what, more = '') => { if (!c) failed++; console.log(`${c ? 'ok  ' : 'FAIL'} ${what}${c || !more ? '' : `\n     ${more}`}`); };

// --- Each file's Cache-Control and type ---
const YEAR = 'public, max-age=31536000, immutable', HOUR = 'public, max-age=3600';
const expect = {
  'index.html': 'no-cache', 'paused.html': 'no-store', 'robots.txt': HOUR, 'sweden-mask.json': HOUR, 'stop-places.json': HOUR,
  'rail-net.json': HOUR, 'rail-trv-lines.geojson': HOUR, 'assets/index-AbC123.js': YEAR, 'assets/index-AbC123.css': YEAR, 'assets/x/y.png': YEAR,
  'map/style.json': HOUR, 'map/sprites/a.png': HOUR, 'glyphs/Outfit-Bold/0-255.pbf': HOUR, 'fonts/outfit.woff2': HOUR,
  'og.jpg': null, 'licences.txt': null, 'apple-touch-icon.png': null, 'rail-net.json.bak': null, 'x/index.html': 'no-cache',
};
const wrong = Object.entries(expect).filter(([p, v]) => cacheControlFor(p) !== v).map(([p, v]) => `${p}: ${cacheControlFor(p)} (wanted ${v})`);
ok(!wrong.length, 'Cache-Control as one.com\'s rules gave it: the page no-cache, assets/ a year, map/ glyphs/ fonts/ and the named files an hour, paused never kept, others none', wrong.join('; '));
ok(contentTypeFor('index.html').startsWith('text/html') && contentTypeFor('assets/a.js').startsWith('text/javascript') && contentTypeFor('a.mjs').startsWith('text/javascript')
  && contentTypeFor('glyphs/a/0-255.pbf') === 'application/x-protobuf' && contentTypeFor('f.woff2') === 'font/woff2' && contentTypeFor('rail.geojson') === 'application/geo+json'
  && contentTypeFor('og.JPG') === 'image/jpeg' && contentTypeFor('x.exe') === null && contentTypeFor('noending') === null && contentTypeFor('a.json.') === null,
  'Content-Type by ending; an unknown ending or none gets no type (the run stops on it)');
const dist = join(ROOT, 'dist-public');
if (existsSync(join(dist, 'index.html'))) {
  const files = [];
  (function walk(d, rel) { for (const n of readdirSync(d)) { const p = join(d, n), r = rel ? `${rel}/${n}` : n; if (statSync(p).isDirectory()) walk(p, r); else files.push(r); } })(dist, '');
  const untyped = files.filter(f => !contentTypeFor(f)), clash = files.filter(f => OURS.has(f.split('/')[0])), scripts = files.filter(f => refused(f));
  const assetsNot = files.filter(f => f.startsWith('assets/') && cacheControlFor(f) !== YEAR);
  ok(!untyped.length && !clash.length && !scripts.length && !assetsNot.length && cacheControlFor('index.html') === 'no-cache',
    `every file of the built page (${files.length}, dist-public) has a type and its cache rule, none clashes with the site's own names or is a script`,
    `untyped: ${untyped.join(', ')}; clash: ${clash.join(', ')}; scripts: ${scripts.join(', ')}; assets not a year: ${assetsNot.join(', ')}`);
} else console.log('note: no dist-public/index.html here: the built page\'s files not looked at (npm run build:public makes it)');

// --- No script, nothing under api/ ---
ok(['count/i.php', 'a.PHP', 'x.phtml', 'y.phar', 'z.php7', 'api/x.json', 'api/'].every(f => refused(f)) && ['index.html', 'apis/x.json', 'assets/php.js', 'map/api.json'].every(f => !refused(f)),
  'refused: every .php, .phtml, .phar and anything under api/ (count/i.php too, since R2); names merely containing them pass');
ok(['tiles', '.sparat-site', 'paused.html', 'dev', 'dev-light'].every(n => OURS.has(n)), 'the site\'s own names are never part of a page: tiles/, the marker, the paused page, the test pages');
ok(/Disallow: \/tiles\//.test(ROBOTS) && !/Disallow: \/\s*$/m.test(ROBOTS) && /Disallow: \/\s*$/m.test(DATA_ROBOTS), 'robots.txt: the page open to link previews, the tiles shut; the data address shut whole');
ok(SITE_URL === 'https://xn--sprat-nra.app' && DATA_URL === 'https://data.xn--sprat-nra.app/', 'the addresses: spårat.app and data.spårat.app');

// --- The commands: what went, wrong options, remove without its address ---
const tmp = mkdtempSync(join(tmpdir(), 'deploy-check-'));
const env = join(tmp, 'site.env');
writeFileSync(env, `R2_ACCOUNT_ID=${'0'.repeat(32)}\nR2_ACCESS_KEY_ID=k\nR2_SECRET_ACCESS_KEY=s\n`);
const run = (...a) => spawnSync(process.execPath, ['tools/deploy.mjs', ...a], { cwd: ROOT, encoding: 'utf8', timeout: 20000 });
for (const [a, why] of [[['rules'], 'went'], [['tiles', '--env', env], 'went'], [['all', '--env', env], 'went'], [['page', '--env', env, '--sbu', 'dev'], 'unknown option'],
  [['page', '--env', env, '--sub'], 'has no value'], [['page', '--env', env, '--sub', 'prod'], '--sub takes'], [['page', '--env', env, '--yes', SITE_URL], '--yes goes only'],
  [['remove', '--env', env], 'deletes EVERYTHING'], [['remove', '--env', env, '--yes', 'https://sparat.rangner.com'], 'is not that address'], [['page'], '--env']]) {
  const r = run(...a), out = r.stdout + r.stderr;
  ok(r.status === 2 && (why === 'went' ? /is not something it does/.test(out) : out.includes(why)), `deploy.mjs ${a.map(x => x === env ? '<env>' : x).join(' ')}: stops before anything is sent (${why})`, `exit ${r.status}: ${out.slice(0, 200)}`);
}
rmSync(tmp, { recursive: true, force: true });

// --- Files that left the page (deploy.mjs leftThePage): kept a day after they left, a stamp only while gone ---
{
  const H = 3600e3, t0 = Date.UTC(2026, 11, 1), page = (...n) => new Set(['index.html', ...n]);
  const record = { files: {}, gone: {} };
  let r = leftThePage(record, page('y.js'), ['index.html', 'x.js', 'y.js'], t0);
  ok(r.wait.join() === 'x.js' && !r.drop.length && record.gone['x.js'] === t0, 'left the page: a file the new page no longer has is kept, stamped with when it left');
  r = leftThePage(record, page('x.js', 'y.js'), ['index.html', 'x.js', 'y.js'], t0 + 2 * H);
  ok(!r.wait.length && !r.drop.length && !('x.js' in record.gone), 'left the page: a file that is in the page again loses its stamp', JSON.stringify(record.gone));
  r = leftThePage(record, page('y.js'), ['index.html', 'x.js', 'y.js'], t0 + 170 * H);
  ok(r.wait.join() === 'x.js' && !r.drop.length && record.gone['x.js'] === t0 + 170 * H, 'left the page: gone, back, gone again a week later: kept a day from the second leaving, not deleted at once', JSON.stringify(r));
  r = leftThePage(record, page('y.js'), ['index.html', 'x.js', 'y.js'], t0 + 190 * H);
  const r2 = leftThePage(record, page('y.js'), ['index.html', 'x.js', 'y.js'], t0 + 195 * H);
  ok(r.wait.join() === 'x.js' && !r.drop.length && r2.drop.join() === 'x.js' && !r2.wait.length, 'left the page: kept for a day (20 h: kept; 25 h: deleted), the page\'s own files never', JSON.stringify([r, r2]));
}

console.log(failed ? `deploy-rules-check FAILED (${failed})` : 'deploy-rules-check ok');
process.exit(failed ? 1 : 0);
