// Builds the public page (public-plan step 3) into dist-public/: no key (VITE_TRV_KEY emptied), the data from the
// fetcher's files (VITE_DATA_URL; taps from them too since plan step 4, 2026-11-17), then searches the build for the key
// (tools/key-search.mjs) and fails if it is there. dist/ (the phone build, with the key) is not touched.
// The background map from our own tiles (public-plan step 5, tools/map-file.mjs; single tiles in R2 since 2026-12-07,
// docs/cloudflare-move.md step 5): --tiles <address template ending in {z}/{x}/{y}.pbf> (VITE_TILES_URL); without it,
// OpenFreeMap as on the dev page. (--map, the one .pmtiles file's address, went with one.com.)
// Run: npm run build:public -- --data <files address> --tiles <tiles address template>
//   e.g. --data http://localhost:8090/ (the fetcher's --serve here) or https://data.xn--sprat-nra.app/ (tools/deploy.mjs).
// --base /dev/: a page that lives in a folder of the site (the redesign's test page, tools/deploy.mjs --sub; Max,
// 2026-11-24); the page's own files (rail-net.json, map/, glyphs/, fonts/) are read beside it.
// --site <the page's own address, e.g. https://xn--sprat-nra.app/>: the link preview (soft launch, 2026-12-03; Max:
// "Keep. Go all"): what a chat shows under a shared link (og:*, the picture public/og.jpg from tools/og-image.mjs), the
// iPhone's home-screen icon, and, for a --base build only (/dev, /dev-light), "don't list it" for search engines (noindex); for the site's own page, its one address (canonical). The site's own page is
// listed since 2026-12-14 (Max: searchable, "Beta" kept, "like google gmail"). Only the public build: the dev page and
// the app don't.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { isSecretName, settingsIn, projectSettingsFiles } from './key-search.mjs';

const arg = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? null : process.argv[i + 1]; };
const data = arg('data') ?? process.env.VITE_DATA_URL;
const tiles = arg('tiles') ?? process.env.VITE_TILES_URL ?? '';
if (arg('map')) { console.log('--map went 2026-12-07: --tiles <address template> (tools/map-file.mjs tiles)'); process.exit(2); }
if (tiles && !/^https?:\/\/\S+\/\{z\}\/\{x\}\/\{y\}\.pbf$/.test(tiles)) { console.log(`--tiles must end in /{z}/{x}/{y}.pbf (got ${tiles})`); process.exit(2); }
const base = arg('base');
if (base && !/^\/([a-z0-9-]+\/)+$/.test(base)) { console.log(`--base must look like /dev/ (got ${base})`); process.exit(2); }
// --count <address of the viewer count, count/worker.mjs: https://count.xn--sprat-nra.app/i>: the viewer count (2026-11-23, src/count.js); only the real site's build has it
// (tools/deploy.mjs page), so test builds never count.
const countUrl = arg('count') ?? '';
const site = arg('site');
if (site && !/^https:\/\/[^/]+\/([a-z0-9-]+\/)*$/.test(site)) { console.log(`--site must look like https://xn--sprat-nra.app/ (got ${site})`); process.exit(2); }
if (!data) { console.log('build:public needs --data <address of the fetcher\'s files> (and --tiles <address template of the map tiles>)'); process.exit(2); }

// Values already in the environment win over .env (Vite), so the key is empty in this build. And not only the key
// (2026-12-05, v1 review r7-7 d): Vite hands the page every VITE_ name it finds, in the environment and in the
// project's settings files (.env, .env.local, .env.production, ...), so the next key added under such a name would
// have been built into the public page. Every VITE_ name found there is emptied unless key-search.mjs's own list
// says it is no secret (isSecretName: one list; today the three addresses this build sets itself, just below).
// Only names are read here, never a value.
// (the maintenance notice beside the page, src/notice.js: only a build with --site has one)
const OWN = { VITE_DATA_URL: data, VITE_TILES_URL: tiles, VITE_MAP_URL: '', VITE_COUNT_URL: countUrl, VITE_NOTICE_URL: site ? `${site}notice.json` : '' };
const viteNames = new Set(['VITE_TRV_KEY', ...Object.keys(process.env),
  ...projectSettingsFiles().filter(f => existsSync(f)).flatMap(f => settingsIn(readFileSync(f, 'utf8')).map(([name]) => name))]
  .filter(n => n.startsWith('VITE_')));
// The tracks and the stopping places are asked for by one name each and kept an hour by the web host
// (tools/deploy.mjs HT_ROOT), so a visitor back within the hour after a release ran the new page on the old files
// (2026-12-05, v1 review r7-8). The page now asks for them with ?v=<the first 10 characters of the file's SHA-256>
// (src/main.js VITE_NET_V, src/station-list.js VITE_STOPS_V): a changed file has a new address, an unchanged one
// keeps its address and its place in the visitor's cache. Set here only, in no settings file; the developer's page
// and the app have none and ask as before.
// The tracks file is made on this computer and is not in git (tools/rail-net.mjs), so a fresh folder has none: the
// page would be built, pass, and show trains gliding in straight lines. The build stops instead.
const NET = 'public/rail-net.json', STOPS = 'public/stop-places.json';
if (!existsSync(NET)) { console.log(`build:public: ${NET} is not here (git does not hold it): make it first, node tools/rail-net.mjs, or copy it from the main folder. Nothing built.`); process.exit(2); }
const hashOf = f => (existsSync(f) ? createHash('sha256').update(readFileSync(f)).digest('hex').slice(0, 10) : '');
OWN.VITE_NET_V = hashOf(NET);
OWN.VITE_STOPS_V = hashOf(STOPS);
// The same for the map's two styles (one mark for both) and the Sweden mask (src/map.js; 2026-12-08, the review of the
// move: a release changing map/light.json ran the new page on the old style for up to an hour).
OWN.VITE_STYLE_V = createHash('sha256').update(readFileSync('public/map/light.json')).update(readFileSync('public/map/dark.json')).digest('hex').slice(0, 10);
OWN.VITE_MASK_V = hashOf('public/sweden-mask.json');
const emptied = [...viteNames].filter(n => isSecretName(n) && !(n in OWN)).sort();
const env = { ...process.env, ...Object.fromEntries(emptied.map(n => [n, ''])), ...OWN };
const build = spawnSync('npx', ['vite', 'build', '--outDir', 'dist-public', '--emptyOutDir', ...(base ? ['--base', base] : [])], { stdio: 'inherit', env, shell: true });
if (build.status !== 0) process.exit(build.status ?? 1);
// The page's head, after the build (index.html in the project stays as the dev page and the app use it).
const PAGE = 'dist-public/index.html';
let html = readFileSync(PAGE, 'utf8');
const esc = t => t.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const DESCRIPTION = "Sveriges tåg i realtid · A live map of Sweden's trains";
// theme-color (the browser's own bar round the page): the page's colour in each look, by the phone's light or dark
// (2026-12-05, after index.html's color-scheme line, v1 review r6-7: until then the light colour alone, so a dark
// phone had a light bar over the dark start screen). The two values are the start screen's own in index.html
// (#splash, light and dark) and src/colours.js `page`. The light one first: a browser that does not read `media`
// here takes the first, as before. By the phone only: a look chosen in Settings against the phone's (Light on a
// dark phone) keeps the phone's bar colour; the program sets no theme-color.
const head = [
  `<meta name="description" content="${esc(DESCRIPTION)}">`,
  ...(base ? ['<meta name="robots" content="noindex">'] : []),
  // (the site's one address for search engines: spårat.app/index.html and ?train= links are the same page; Max,
  // 2026-12-21, after Search Console listed the site's other addresses)
  ...(site && !base ? [`<link rel="canonical" href="${site}">`] : []),
  '<meta name="theme-color" media="(prefers-color-scheme: light)" content="#f7f3ec">',
  '<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#1d2130">',
  '<link rel="apple-touch-icon" href="apple-touch-icon.png">',
  ...(site ? ['<meta property="og:type" content="website">', '<meta property="og:site_name" content="Spårat">',
    '<meta property="og:title" content="Spårat">', `<meta property="og:description" content="${esc(DESCRIPTION)}">`,
    // (no og:url: a chat's card opens that address, not the link that was shared, so a train link's card opened the
    // plain map; Max's iPhone, 2026-12-05. Without it the card opens the shared link itself.)
    `<meta property="og:image" content="${site}og.jpg">`,
    '<meta property="og:image:width" content="1200">', '<meta property="og:image:height" content="630">',
    '<meta property="og:locale" content="sv_SE">', '<meta name="twitter:card" content="summary_large_image">'] : []),
];
if (!html.includes('</title>')) { console.log(`${PAGE} has no </title>`); process.exit(1); }
html = html.replace('</title>', `</title>\n  ${head.join('\n  ')}`);
// What the page is, in words a search engine can read (Max, 2026-12-21, "Do 2": the page's only text was its menus',
// and Google showed it for no search): both languages, out of sight (a screen reader reads it too), the site's own
// page only. Keep it true to what the page does.
const ABOUT_TEXT = [
  '<div style="position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap">',
  '  <h1>Spårat - Sveriges tåg i realtid på karta</h1>',
  '  <p>Se var alla tåg i Sverige är just nu, hur försenade de är och när de kommer fram. Avgångar och ankomster för varje station, tågens hållplatser, inställda tåg, störningar och dagens trafik i efterhand (Rewind). Gratis och utan reklam, byggt på Trafikverkets öppna data.</p>',
  '  <p lang="en">Spårat is a live map of Sweden\'s trains: where every train is right now, how late it is and when it arrives. Departures and arrivals for every station, each train\'s stops, cancelled trains, disruptions, and the day\'s traffic played back (Rewind). Free and ad-free, built on open data from Trafikverket, the Swedish Transport Administration.</p>',
  '</div>',
];
if (site && !base) {
  if (!html.includes('</body>')) { console.log(`${PAGE} has no </body>`); process.exit(1); }
  html = html.replace('</body>', `  ${ABOUT_TEXT.join('\n  ')}\n</body>`);
}
// The project's notes in index.html's comments (names, dates, links to working pages) stay out of the public page
// (2026-12-03); a comment inside a script or style would be cut short, so the build stops on one there.
if (/<(script|style)\b[^>]*>(?:(?!<\/\1>)[\s\S])*<!--/i.test(html)) { console.log(`${PAGE}: a <!-- inside a script or style: not stripped`); process.exit(1); }
html = html.replace(/[ \t]*<!--[\s\S]*?-->[ \t]*\r?\n?/g, '');
// The same notes inside index.html's own scripts (2026-12-05, v1 review r8-9: the // and /* */ comments there named
// the owner, dates and working pages, and stayed). Taken out of each inline script: every /* */ comment, and every
// // comment that has its line to itself; a // comment after code on its line stays. A script is only changed when
// the program it is stays exactly the same: the script is read by Vite's own parser before and after, and the two
// must give the same program (every statement, name, text and number; only the places in the text differ). If they
// don't, or a script can't be read (or is not plain JavaScript: a module, JSON), that script is left as it was and
// the build says so. The style block needs none of this: Vite packs it and its comments go; one left is said.
const stripped = await stripScriptComments(html);
html = stripped.html;
for (const note of stripped.notes) console.log(`${PAGE}: ${note}`);
for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) if (m[1].includes('/*')) console.log(`${PAGE}: a /* in a style block: not stripped (Vite's packing left it)`);
writeFileSync(PAGE, html);
console.log(`built dist-public/: data ${data}, map ${tiles || 'OpenFreeMap'}${base ? `, in ${base}` : ''}, viewer count ${countUrl || 'off'}`
  + `; tracks ?v=${OWN.VITE_NET_V}, stopping places ?v=${OWN.VITE_STOPS_V || 'none'}; emptied: ${emptied.join(', ')}; comments out of ${stripped.done} inline script${stripped.done === 1 ? '' : 's'}`);
// Every secret, and a search that can't run is a failure too (plan to beta phase B, 2026-11-17: exit 2 used to pass).
const search = spawnSync('node', ['tools/key-search.mjs', 'dist-public'], { stdio: 'inherit' });
process.exit(search.status === 0 ? 0 : 1);

// --- The comments out of the page's inline scripts (used above) ---
// A script's text without its /* */ comments and its whole-line // comments, or null when it can't tell (a text
// between backticks with ${ } in it, a comment or text that never ends). It knows texts between quotes (so the //
// of an address and a /* inside a text stay) and guesses what is a regular expression from what stands before it;
// a wrong guess is caught by the comparison in stripScriptComments, which is what makes this safe, not the guess.
function withoutComments(code) {
  const n = code.length, isId = ch => /[\w$]/.test(ch);
  const BEFORE_REGEX = new Set(['return', 'typeof', 'case', 'in', 'of', 'void', 'delete', 'throw', 'new', 'do', 'else', 'instanceof', 'yield', 'await']);
  let out = '', i = 0, sig = '', word = '', joined = false;   // sig: the last character of code; word: the name it ends
  const take = (text) => {
    for (const ch of text) {
      if (/\s/.test(ch)) { joined = false; continue; }
      word = isId(ch) ? (joined && isId(sig) ? word + ch : ch) : '';
      sig = ch; joined = true;
    }
    out += text;
  };
  const lineSoFar = () => out.slice(out.lastIndexOf('\n') + 1);
  while (i < n) {
    const c = code[i], d = code[i + 1];
    if (c === '/' && d === '/') {
      const nl = code.indexOf('\n', i), end = nl < 0 ? n : nl;
      if (/^[ \t]*$/.test(lineSoFar())) { out = out.slice(0, out.length - lineSoFar().length); i = Math.min(n, end + 1); }   // its line to itself: the line goes
      else { out += code.slice(i, end); i = end; }   // after code: stays (not counted as code for the guess)
    } else if (c === '/' && d === '*') {
      const end = code.indexOf('*/', i + 2);
      if (end < 0) return null;
      const rest = /^[ \t]*(\r?\n|$)/.exec(code.slice(end + 2));
      if (rest && /^[ \t]*$/.test(lineSoFar())) { out = out.slice(0, out.length - lineSoFar().length); i = end + 2 + rest[0].length; }   // lines to itself: they go
      else if (rest) { out = out.replace(/[ \t]+$/, ''); i = end + 2; }   // last on its line: with the blanks before it
      else { out += ' '; i = end + 2; }   // in the middle of a line: a blank keeps the words apart
    } else if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      for (; j < n && code[j] !== c; j++) {
        if (code[j] === '\\') j++;
        else if (c === '`' ? code[j] === '$' && code[j + 1] === '{' : code[j] === '\n') return null;
      }
      if (j >= n) return null;
      out += code.slice(i, j + 1); sig = c; word = ''; joined = true; i = j + 1;
    } else if (c === '/' && (sig === '' || '(,=:[!&|?{};+-*%<>~^'.includes(sig) || BEFORE_REGEX.has(word))) {
      let j = i + 1, inClass = false;   // a regular expression, to its closing /
      for (; j < n && (inClass || code[j] !== '/'); j++) {
        if (code[j] === '\\') j++;
        else if (code[j] === '\n') return null;
        else if (code[j] === '[') inClass = true;
        else if (code[j] === ']') inClass = false;
      }
      if (j >= n) return null;
      out += code.slice(i, j + 1); sig = ')'; word = ''; joined = true; i = j + 1;   // (what follows it is code, as after a bracket)
    } else { take(c); i++; }
  }
  return out;
}
// Every inline script of the page through withoutComments, kept only when Vite's parser reads the same program
// from it as from the script as it was. -> { html, done (scripts changed), notes (scripts left, and why) }
async function stripScriptComments(page) {
  const notes = [];
  let parseAst = null, done = 0, nth = 0;
  try { ({ parseAst } = await import('vite')); } catch (e) { notes.push(`Vite's parser could not be loaded (${e.message.split('\n')[0]})`); }
  const program = code => JSON.stringify(parseAst(code), (k, v) => (k === 'start' || k === 'end' || k === 'loc' || k === 'range' ? undefined : v));
  const out = page.replace(/(<script\b([^>]*)>)([\s\S]*?)(<\/script>)/gi, (all, open, attrs, code, close) => {
    if (/\bsrc\s*=/i.test(attrs) || !code.trim()) return all;
    nth++;
    if (!/\/\/|\/\*/.test(code)) return all;
    const leave = why => { notes.push(`inline script ${nth}: its comments are left in (${why})`); return all; };
    if (/\btype\s*=/i.test(attrs) && !/\btype\s*=\s*["']?(text|application)\/javascript["']?/i.test(attrs)) return leave('not a plain script');
    if (typeof parseAst !== 'function') return leave('no parser');
    const bare = withoutComments(code);
    if (bare === null) return leave('a text or comment the stripper can\'t follow');
    try { if (program(bare) !== program(code)) return leave('without them it would not be the same program'); }
    catch (e) { return leave(`the parser stopped: ${String(e.message).split('\n')[0]}`); }
    if (bare !== code) done++;
    return open + bare + close;
  });
  return { html: out, done, notes };
}
