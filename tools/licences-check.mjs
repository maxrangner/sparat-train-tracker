// The licence file the site and the app carry (public/licences.txt) still matches what they are built with (the launch
// plan's Phase 3, 2026-12-08: the texts were put together by hand on 2026-12-05, so a library update could leave an old
// version or a missing library there unnoticed; a review of the plan found it). Offline, a second.
//   - every library heading ("<name> <version>" over "npm package: <package>") has the version installed in node_modules;
//   - every library that goes into the page or the app has its heading: package.json's dependencies but the ones the
//     page and the app never carry (NOT_SHIPPED), and every library MapLibre GL JS itself depends on;
//   - section 2 is the NOTICE file exactly; nothing is marked "not included".
// Run: node tools/licences-check.mjs   (exit 1 on a find)
import { readFileSync, existsSync } from 'node:fs';

// In package.json's dependencies, but never in the page or the app: the fetcher's (aws4fetch, nodemailer: the Linux
// PC) and the map file reader of the tools and the dev page's #map= (pmtiles: src/map.js loads it only for a
// pmtiles:// address, which the public build never has).
const NOT_SHIPPED = new Set(['aws4fetch', 'nodemailer', 'pmtiles']);
const lic = readFileSync('public/licences.txt', 'utf8');
const pkg = p => { const f = `node_modules/${p}/package.json`; return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null; };
const finds = [];

const listed = new Map();   // package -> version in the file
for (const m of lic.matchAll(/^(.+) (\d+\.\d+\.\d+)\r?\nnpm package: (\S+)/gm)) listed.set(m[3], m[2]);
for (const [p, v] of listed) {
  const got = pkg(p)?.version;
  if (!got) finds.push(`${p}: listed (${v}) but not installed`);
  else if (got !== v) finds.push(`${p}: the file says ${v}, installed ${got}`);
}
const own = JSON.parse(readFileSync('package.json', 'utf8'));
const want = [...Object.keys(own.dependencies ?? {}).filter(p => !NOT_SHIPPED.has(p)),
  ...Object.keys(pkg('maplibre-gl')?.dependencies ?? {}).filter(p => !p.startsWith('@types/'))];
for (const p of want) if (!listed.has(p)) finds.push(`${p}: in the page or the app, but no heading in public/licences.txt`);
for (const p of NOT_SHIPPED) if (listed.has(p)) finds.push(`${p}: listed, but the page and the app don't carry it (NOT_SHIPPED)`);

if (!lic.includes(readFileSync('NOTICE', 'utf8').trimEnd())) finds.push('section 2 is not the NOTICE file as it is now');
if (/not included/i.test(lic)) finds.push('something is still marked "not included"');

for (const f of finds) console.log('FAIL', f);
console.log(finds.length ? `licences-check: ${finds.length} find(s)` : `licences-check ok: ${listed.size} libraries, versions as installed; NOTICE copied whole`);
process.exit(finds.length ? 1 : 0);
