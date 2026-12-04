// Builds the public page (public-plan step 3) into dist-public/: no key (VITE_TRV_KEY emptied), the data from the
// fetcher's files (VITE_DATA_URL; taps from them too since plan step 4, 2026-11-17), then searches the build for the key
// (tools/key-search.mjs) and fails if it is there. dist/ (the phone build, with the key) is not touched.
// The background map from our own file (public-plan step 5, tools/map-file.mjs): --map <address of the .pmtiles file>
// (VITE_MAP_URL); without it, OpenFreeMap as on the dev page.
// Run: npm run build:public -- --data <files address> --map <map file address>
//   e.g. --data http://localhost:8090/ (the fetcher's --serve here) or the folder on one.com (step 7).
// --base /dev/: a page that lives in a folder of the site (the redesign's test page, tools/deploy.mjs --sub; Max,
// 2026-11-24); the page's own files (rail-net.json, map/, glyphs/, fonts/) are read beside it.
// --site <the page's own address, e.g. https://sparat.rangner.com/>: the link preview (soft launch, 2026-12-03; Max:
// "Keep. Go all"): what a chat shows under a shared link (og:*, the picture public/og.jpg from tools/og-image.mjs), the
// iPhone's home-screen icon, and "don't list it" for search engines (noindex: robots.txt no longer shuts everything,
// or the chats' preview readers that obey it could read nothing). Only the public build: the dev page and the app don't.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const arg = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? null : process.argv[i + 1]; };
const data = arg('data') ?? process.env.VITE_DATA_URL;
const mapFile = arg('map') ?? process.env.VITE_MAP_URL ?? '';
const base = arg('base');
if (base && !/^\/([a-z0-9-]+\/)+$/.test(base)) { console.log(`--base must look like /dev/ (got ${base})`); process.exit(2); }
// --count <address of count/i.php>: the viewer count (2026-11-23, src/count.js); only the real site's build has it
// (tools/deploy.mjs page), so test builds never count.
const countUrl = arg('count') ?? '';
const site = arg('site');
if (site && !/^https:\/\/[^/]+\/([a-z0-9-]+\/)*$/.test(site)) { console.log(`--site must look like https://sparat.rangner.com/ (got ${site})`); process.exit(2); }
if (!data) { console.log('build:public needs --data <address of the fetcher\'s files> (and --map <address of the map file>)'); process.exit(2); }

// Values already in the environment win over .env (Vite), so the key is empty in this build.
const env = { ...process.env, VITE_TRV_KEY: '', VITE_DATA_URL: data, VITE_MAP_URL: mapFile, VITE_COUNT_URL: countUrl };
const build = spawnSync('npx', ['vite', 'build', '--outDir', 'dist-public', '--emptyOutDir', ...(base ? ['--base', base] : [])], { stdio: 'inherit', env, shell: true });
if (build.status !== 0) process.exit(build.status ?? 1);
// The page's head, after the build (index.html in the project stays as the dev page and the app use it).
const PAGE = 'dist-public/index.html';
let html = readFileSync(PAGE, 'utf8');
const esc = t => t.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const DESCRIPTION = "Sveriges tåg i realtid · A live map of Sweden's trains";
const head = [
  `<meta name="description" content="${esc(DESCRIPTION)}">`,
  '<meta name="robots" content="noindex">',
  '<meta name="theme-color" content="#f7f3ec">',
  '<link rel="apple-touch-icon" href="apple-touch-icon.png">',
  ...(site ? ['<meta property="og:type" content="website">', '<meta property="og:site_name" content="Spårat">',
    '<meta property="og:title" content="Spårat">', `<meta property="og:description" content="${esc(DESCRIPTION)}">`,
    `<meta property="og:url" content="${site}">`, `<meta property="og:image" content="${site}og.jpg">`,
    '<meta property="og:image:width" content="1200">', '<meta property="og:image:height" content="630">',
    '<meta property="og:locale" content="sv_SE">', '<meta name="twitter:card" content="summary_large_image">'] : []),
];
if (!html.includes('</title>')) { console.log(`${PAGE} has no </title>`); process.exit(1); }
html = html.replace('</title>', `</title>\n  ${head.join('\n  ')}`);
// The project's notes in index.html's comments (names, dates, links to working pages) stay out of the public page
// (2026-12-03); a comment inside a script or style would be cut short, so the build stops on one there.
if (/<(script|style)\b[^>]*>(?:(?!<\/\1>)[\s\S])*<!--/i.test(html)) { console.log(`${PAGE}: a <!-- inside a script or style: not stripped`); process.exit(1); }
html = html.replace(/[ \t]*<!--[\s\S]*?-->[ \t]*\r?\n?/g, '');
writeFileSync(PAGE, html);
console.log(`built dist-public/: data ${data}, map ${mapFile || 'OpenFreeMap'}${base ? `, in ${base}` : ''}, viewer count ${countUrl || 'off'}`);
// Every secret, and a search that can't run is a failure too (plan to beta phase B, 2026-11-17: exit 2 used to pass).
const search = spawnSync('node', ['tools/key-search.mjs', 'dist-public'], { stdio: 'inherit' });
process.exit(search.status === 0 ? 0 : 1);
