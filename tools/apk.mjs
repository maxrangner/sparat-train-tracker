// The Android app (2026-11-16): npm run apk. Builds the page (vite build → dist/), copies it into the Android project
// (npx cap sync), builds a debug APK with Gradle, and puts it in dist/ (so the phone server, port 4173, offers it:
// http://<PC>:4173/<name>.apk). The app is the same page inside Android's built-in browser.
//   npm run apk               the dev app, dist/sparat-dev.apk: it reads Trafikverket itself with the key from .env,
//                             which is inside it, as in dist/: never share it.
//   npm run apk -- --public   the app without a key (2026-11-17, Max: "a first real APK without key"), dist/sparat-<version>.apk:
//                             as the public page, it reads the Linux PC's files, the map's tiles and the count at
//                             spårat.app (tools/deploy.mjs's addresses, since 2026-12-07);
//                             the key search runs over what goes into it and stops the build on a find.
//   npm run apk -- --store --env D:/dev/sparat-site.env   the app for others (format-lock prep, 2026-12-16): as
//                             --public, signed with the release key (beside the project folder, SPARAT_KEYSTORE elsewhere; its password
//                             ANDROID_KEYSTORE_PASS in the settings file), checked with apksigner. It can't install
//                             over a debug-signed one (uninstall that first: its favourites go with it).
// The other two are signed with Android's debug signature (fine on Max's own phone).
// Refused (2026-12-16): without public/rail-net.json (the app would have no tracks), a public app whose map tiles
// aren't all up (tiles/<date>/done.json), a version whose middle or last number is 100 or more (the version code,
// major × 10000 + minor × 100 + patch, would collide), and an app whose internal address isn't pinned to
// https://localhost in capacitor.config.json (another address is another storage: every favourite and setting gone).
// Needs: Java 21 (Capacitor 7 and later; JAVA_HOME, or the Temurin 21 in %LOCALAPPDATA%\Programs\Java), the Android SDK
// (ANDROID_HOME, or %LOCALAPPDATA%\Android\Sdk). The first build downloads Gradle and Android's build parts.
import { execSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SITE_URL, DATA_URL, COUNT_URL } from './deploy.mjs';
import { tilesTemplate } from '../src/map-tiles.js';

const STORE = process.argv.includes('--store');
// --test-notice (2026-12-16): as --public, but it reads /dev's notice.json (tools/deploy.mjs notice|app --sub dev), for trying
// the app's messages on a phone without touching the site's; dist/sparat-test.apk.
const TEST_NOTICE = process.argv.includes('--test-notice');
const PUBLIC = STORE || TEST_NOTICE || process.argv.includes('--public');
if (STORE && TEST_NOTICE) { console.log('apk: refused: --store and --test-notice together (a test build is never one for others)'); process.exit(1); }
const argOf = n => { const i = process.argv.indexOf(n); return i < 0 ? null : process.argv[i + 1]; };
const refuse = why => { console.log(`apk: refused: ${why}`); process.exit(1); };

// The guards, before anything is built.
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
if (!/^\d+\.\d+\.\d+$/.test(version) || version.split('.').slice(1).some(x => Number(x) >= 100)) refuse(`version ${version}: the middle and last numbers must stay under 100 (the app's version code would collide)`);
const capConfig = JSON.parse(readFileSync('capacitor.config.json', 'utf8'));
if (capConfig.server?.androidScheme !== 'https' || capConfig.server?.hostname !== 'localhost') refuse('capacitor.config.json must keep server.androidScheme "https" and server.hostname "localhost": the app\'s storage (favourites, settings) belongs to that address');
if (!existsSync('public/rail-net.json')) refuse('no public/rail-net.json (the tracks; node tools/rail-net.mjs makes it)');
let keystorePass = null, siteCfg = null;
const KEYSTORE = process.env.SPARAT_KEYSTORE ?? join(process.cwd(), '..', 'sparat-release.keystore');   // (whole: Gradle runs in another folder)
const envPath = argOf('--env');
if (envPath) {
  const { settingsIn } = await import('./key-search.mjs');
  siteCfg = Object.fromEntries(settingsIn(readFileSync(envPath, 'utf8')));
}
if (STORE) {
  if (!envPath) refuse('--store needs --env <the site settings file> (the release key\'s password)');
  keystorePass = siteCfg.ANDROID_KEYSTORE_PASS ?? null;
  if (!keystorePass) refuse(`no ANDROID_KEYSTORE_PASS in ${envPath}`);
  if (!existsSync(KEYSTORE)) refuse(`no release key at ${KEYSTORE}`);
}
const local = process.env.LOCALAPPDATA ?? '';
const javaDir = join(local, 'Programs', 'Java');
const JAVA_HOME = process.env.JAVA_HOME
  ?? (existsSync(javaDir) ? readdirSync(javaDir).filter(d => d.startsWith('jdk-21')).map(d => join(javaDir, d))[0] : undefined);
const SDK = process.env.ANDROID_HOME ?? join(local, 'Android', 'Sdk');
if (!JAVA_HOME || !existsSync(JAVA_HOME)) throw new Error('No Java 21 found: set JAVA_HOME');
if (!existsSync(SDK)) throw new Error('No Android SDK found: set ANDROID_HOME');
writeFileSync('android/local.properties', `sdk.dir=${SDK.replaceAll('\\', '/')}\n`);   // git ignores it

// The public app: values in the environment win over .env (Vite), so the key is empty; the map's tiles are the newest
// cut's (as tools/map-file.mjs tiles puts them up).
const mapDate = readdirSync('data/map').map(n => /^sweden-(\d{4}-\d\d-\d\d)\.pmtiles$/.exec(n)?.[1]).filter(Boolean).sort().at(-1);
if (PUBLIC && !mapDate) throw new Error('no data/map/sweden-<date>.pmtiles (its tiles on the site)');
if (PUBLIC) {
  // (the map the app will ask for, all of it up: tools/map-file.mjs tiles puts done.json last; read through R2 as
  // tools/deploy.mjs does, Cloudflare serves it to nobody. Without the settings file, its first tile over the web)
  let done;
  if (siteCfg) {
    const { createR2, withTries, SITE_BUCKET } = await import('../fetcher/r2.mjs');
    done = await withTries(() => createR2(siteCfg, SITE_BUCKET).head(`tiles/${mapDate}/done.json`)).then(r => r.status, e => e.message);
  } else done = await fetch(`${SITE_URL}/tiles/${mapDate}/0/0/0.pbf`, { signal: AbortSignal.timeout(20000) }).then(r => r.status, e => e.message);
  if (done !== 200) refuse(`the map tiles of ${mapDate} are not on the site (${siteCfg ? `tiles/${mapDate}/done.json` : `tiles/${mapDate}/0/0/0.pbf`}: ${done})`);
}
const env = { ...process.env, JAVA_HOME, ANDROID_HOME: SDK, ...(STORE ? { SPARAT_KEYSTORE: KEYSTORE, SPARAT_KEYSTORE_PASS: keystorePass } : {}),
  // The public app counts its viewers (2026-11-23, src/count.js); a dev APK doesn't.
  ...(PUBLIC ? { VITE_TRV_KEY: '', VITE_DATA_URL: DATA_URL, VITE_TILES_URL: tilesTemplate(SITE_URL, mapDate), VITE_MAP_URL: '', VITE_COUNT_URL: COUNT_URL, VITE_NOTICE_URL: `${SITE_URL}/${TEST_NOTICE ? 'dev/' : ''}notice.json` } : { VITE_COUNT_URL: '', VITE_NOTICE_URL: '' }) };
const run = (cmd, cwd = '.') => execSync(cmd, { cwd, env, stdio: 'inherit' });
run('npx vite build');
if (PUBLIC) {
  const search = spawnSync(process.execPath, ['tools/key-search.mjs', 'dist'], { stdio: 'inherit' });
  if (search.status !== 0) { console.log('apk: stopped, the key search did not pass'); process.exit(1); }
}
run('npx cap sync android');
const task = STORE ? 'assembleRelease' : 'assembleDebug';
run(process.platform === 'win32' ? `.\\gradlew.bat ${task}` : `./gradlew ${task}`, 'android');
const apk = STORE ? 'android/app/build/outputs/apk/release/app-release.apk' : 'android/app/build/outputs/apk/debug/app-debug.apk';
if (STORE) {
  // (signed with the release key: Android's own apksigner says so, or nothing is handed out)
  const tools = join(SDK, 'build-tools'), newest = readdirSync(tools).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1);
  const signer = join(tools, newest, process.platform === 'win32' ? 'apksigner.bat' : 'apksigner');
  const v = process.platform === 'win32' ? spawnSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/c', signer, 'verify', '--print-certs', apk], { env, encoding: 'utf8' })
    : spawnSync(signer, ['verify', '--print-certs', apk], { env, encoding: 'utf8' });
  if (v.status !== 0 || !/CN=Sparat/.test(v.stdout)) refuse(`apksigner does not find the release key's signature on ${apk}`);
  console.log('apk: signed with the release key (apksigner: CN=Sparat)');
}
const name = TEST_NOTICE ? 'sparat-test.apk' : PUBLIC ? `sparat-${version}.apk` : 'sparat-dev.apk';
copyFileSync(apk, `dist/${name}`);
console.log(`\ndist/${name}: ${(statSync(apk).size / 1e6).toFixed(1)} MB${PUBLIC ? ` (no key; data and map from ${SITE_URL}${STORE ? '; release-signed, for others' : ''})` : ''}`);
// (what was built, for tools/release.mjs --public-app: the map's tiles this app asks for, for as long as it is installed)
if (STORE) writeFileSync('dist/app-built.json', JSON.stringify({ version, tiles: mapDate, at: new Date().toISOString() }) + '\n');
