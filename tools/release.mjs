// A release in one command (Max, 2026-11-18: yes to "one release command"; nothing automatic: a session runs it only
// after his yes, and asks him first whether the app goes with it). It stops at the first problem.
//   1. main, with nothing uncommitted;
//   2. the check (tools/check.mjs): what has changed since it last passed (seconds right after the check before main;
//      since 2026-12-03, docs/test-system.md: it ran everything again, ~30 minutes); the screens must run (a page
//      answering, this folder's); two checks at a time; a failure stops everything, nothing goes online; the checks
//      that passed only partly (no live data for a part) are listed, and the release goes on; then main is looked at
//      once more: a file changed while the check ran stops everything;
//   3. the version (docs/versions.md): --feature the middle number (something he can see or use), --fix the last;
//      its own branch chore/version-X.Y.Z, merged --no-ff, tag vX.Y.Z;
//   4. the page online (tools/deploy.mjs page), then the site is read to see it serves the new version;
//   5. --app: the app without a key (tools/apk.mjs --public), dist/sparat-X.Y.Z.apk, for the session to send him;
//      --public-app: the app for others, release-signed (tools/apk.mjs --store), recorded in tools/released-apps.json, and
//      the first time the files' lock turned on (tools/file-formats.json enforced, releasedFrom);
//   6. the push (docs/kit/push.mjs: the before-push searches, then main and the tags);
//   7. the Linux PC: its package (tools/pack-linux.mjs) compared, file by file with fingerprints, with what runs there
//      (data/site/linux.json); when anything differs his commands (copy, `sudo sparat update`), otherwise "nothing to
//      do". After he has updated it: node tools/release.mjs --linux-done (records the package's manifest).
// Run in the main folder: node tools/release.mjs --feature|--fix [--app | --public-app] --env <site settings> [--trailer "<line>"]
//   --dry: only says what it would do (no check, no version, nothing online).
// The site settings (as tools/deploy.mjs: R2's keys; CF_API_TOKEN for pause and the paused look) may also hold LINUX_HOST (e.g. user@address of the Linux PC, for the copy
// command it prints).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { settingsIn } from './key-search.mjs';
import { SITE_URL } from './deploy.mjs';

const args = process.argv.slice(2);
const has = n => args.includes(n);
const arg = n => { const i = args.indexOf(n); return i < 0 ? null : args[i + 1]; };
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();
const RECORD = 'data/site/linux.json';
const pkgVersion = () => JSON.parse(readFileSync('package.json', 'utf8')).version;

// After he has run `sudo sparat update`: the package's own manifest is recorded (its version, the commit it was made
// from, every file's fingerprint), not whatever main is at by then (Codex's beta review point 8).
const MANIFEST = 'dist-linux/sparat/MANIFEST.json';
if (has('--linux-done')) {
  if (!existsSync(MANIFEST)) { console.log(`release: no ${MANIFEST} (make the package first: node tools/pack-linux.mjs)`); process.exit(1); }
  const m = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  // (the package of the release just made, not one made since: the code review of 2026-11-28)
  if (m.version !== pkgVersion()) { console.log(`release: ${MANIFEST} is ${m.version}, not the released ${pkgVersion()}: nothing recorded`); process.exit(1); }
  writeFileSync(RECORD, JSON.stringify({ version: m.version, commit: m.commit, made: m.made, at: new Date().toISOString(), files: m.files }, null, 1) + '\n');
  console.log(`release: the Linux PC recorded as running ${m.version} (${m.commit}, packed ${m.made}; ${Object.keys(m.files).length} files)`);
  process.exit(0);
}

const kind = has('--feature') ? 'feature' : has('--fix') ? 'fix' : null;
// --public-app (format-lock prep, 2026-12-16): the app for others, release-signed (tools/apk.mjs --store). Recorded in
// tools/released-apps.json (its version, commit, the map tiles it asks for: never to be removed while it is in use).
// The first time it also turns the files' lock on: tools/file-formats.json enforced: true, releasedFrom: this tag
// (the HARD RULE, files backwards compatible), so from then on a break fails the check.
const publicApp = has('--public-app');
const envPath = arg('--env'), app = has('--app') || publicApp, dry = has('--dry'), trailer = arg('--trailer');
if (!kind || !envPath) { console.log('node tools/release.mjs --feature|--fix [--app|--public-app] --env <site settings> [--trailer "<line>"] [--dry]  |  --linux-done'); process.exit(2); }
const cfg = Object.fromEntries(settingsIn(readFileSync(envPath, 'utf8')));
const SITE = SITE_URL;   // spårat.app (tools/deploy.mjs; the setting SITE_URL went 2026-12-07 with one.com)
let n = 0;
const step = s => console.log(`\n== ${++n}. ${s}`);
const stop = why => { console.log(`\nrelease STOPPED at step ${n}: ${why}. Nothing after it was done.`); process.exit(1); };
const node = (...a) => spawnSync(process.execPath, a, { stdio: 'inherit' }).status;
const message = text => (trailer ? `${text}\n\n${trailer}` : text);

step('main, nothing uncommitted');
if (git('branch', '--show-current') !== 'main') stop('not on main');
if (git('status', '--porcelain', '--untracked-files=no')) stop('uncommitted changes in main');
const headAtStart = git('rev-parse', 'HEAD');   // (for the second look, after the check)
console.log(`ok: main at ${git('log', '--oneline', '-1')}`);

const [a, b, c] = pkgVersion().split('.').map(Number);
const next = kind === 'feature' ? `${a}.${b + 1}.0` : `${a}.${b}.${c + 1}`;
// (the app's version code is major × 10000 + minor × 100 + patch: 0.100.0 would be 1.0.0's; android/app/build.gradle)
if (app && next.split('.').slice(1).some(x => Number(x) >= 100)) stop(`${next}: the app's version code would collide (the middle and last numbers must stay under 100: make it a new major version)`);
const formats = JSON.parse(readFileSync('tools/file-formats.json', 'utf8'));
const firstPublic = publicApp && !formats.enforced;
if (publicApp && !cfg.ANDROID_KEYSTORE_PASS) stop(`no ANDROID_KEYSTORE_PASS in ${envPath} (the release key's password)`);
if (dry) {
  console.log(`\n(dry) would: run the check, make ${next} (${kind}), put the page on ${SITE}${publicApp ? `, build the app for others (release-signed), record it in tools/released-apps.json${firstPublic ? `, and turn the files' lock on (enforced, releasedFrom v${next})` : ''}` : app ? ', build the app' : ''}, push, and look at the Linux PC (its package made now, as it is in main today):`);
  linuxReport('dist-linux-dry');   // (made beside, not over, the package handed out)
  process.exit(0);
}

// The screen checks must run for a release (SPARAT_RELEASE: tools/check.mjs fails, instead of skipping them, when no
// dev page answers, and fails a check that had nothing to check with; Codex's beta review point 8). Not --full: a
// check that passed on these very files is not run again (2026-12-03).
// Two checks at a time, not the check's usual four (SPARAT_AT_ONCE; one set by the caller is kept): steadier, a few
// minutes slower when much has changed. The 0.11.0 release stopped once on a timing test (day-check, 3641cbd) under
// four at a time, and a release that stops costs more than those minutes.
step('the check');
const checkStarted = Date.now();
if (spawnSync(process.execPath, ['tools/check.mjs'], { stdio: 'inherit', env: { ...process.env, SPARAT_AT_ONCE: process.env.SPARAT_AT_ONCE || '2', SPARAT_RELEASE: '1' } }).status !== 0)
  stop('the check did not pass (or no dev page ran for the screen checks: start npm run dev)');
// The checks that passed only partly (parts not checked for want of live data now), shown here by the release itself
// (TODO 114): the check names them at its own end, hundreds of lines up by the time the release is done, and the
// release went on without a word. Listed, not fatal (docs/test-system.md: "a release lists those parts"; the check
// says "the release goes on"). The check leaves the list in data/.check-last.json (this folder's `release`); one from
// an earlier run is not shown. The release's last line names them once more.
let partly = [];
{
  let rec = null;
  try { rec = JSON.parse(readFileSync('data/.check-last.json', 'utf8'))[process.cwd()]?.release ?? null; } catch { /* said below */ }
  if (!rec || !Array.isArray(rec.partial) || !(Date.parse(rec.at) >= checkStarted)) console.log('\nnote: the check left no list of partly checked parts (data/.check-last.json): its own "partly checked" lines above tell');
  else if (!rec.partial.length) console.log('\nok: no check passed only partly');
  else partly = rec.partial.map(([name]) => name);
  if (partly.length) console.log(`\n!! PARTLY CHECKED: ${rec.partial.length} check(s) passed with parts NOT checked (no live data for them now). The release goes on; tell Max these parts were not checked:`
    + rec.partial.map(([name, lines]) => `\n!!   ${name}: ${lines.join(' | ')}`).join(''));
}
// The first step's look once more (v1 review r9-5): the check takes minutes to half an hour, and the version commit
// below is `git commit -a`. A tracked file saved in this folder meanwhile (another session, a tool), or a branch merged
// into main, went into "version X" unseen and online, with no check run on it. Now that stops the release here, the
// files named, before any version, tag, upload or push. (Tracked files only, as the first look: a new file never added
// and the files git ignores, public/rail-net.json among them, are not seen by either.)
{
  const names = out => out.split('\n').map(l => l.trim()).filter(Boolean);
  const list = f => `${f.slice(0, 12).join(', ')}${f.length > 12 ? `, … (${f.length} files)` : ''}`;
  const branchNow = git('branch', '--show-current');
  if (branchNow !== 'main') stop(`this folder was switched from main to ${branchNow || 'no branch'} while the check ran`);
  const head = git('rev-parse', 'HEAD');
  const committed = head === headAtStart ? [] : names(git('diff', '--name-only', headAtStart, head));
  const edited = names(git('status', '--porcelain', '--untracked-files=no')).map(l => l.replace(/^\S+\s+/, ''));
  if (committed.length || edited.length) stop('files changed while the check ran, so the check did not run on what would be released: '
    + [committed.length ? `main moved from ${headAtStart.slice(0, 7)} to ${head.slice(0, 7)} (${list(committed)})` : '',
       edited.length ? `changed and not committed: ${list(edited)}` : ''].filter(Boolean).join('; ')
    + '. Look at them, commit or take them back, then start the release again (its check runs only what they touch)');
  console.log(`ok: main as it was before the check (${head.slice(0, 7)}${head === headAtStart ? '' : `, moved from ${headAtStart.slice(0, 7)} with no file changed`}, nothing uncommitted)`);
}

step(`the version: ${pkgVersion()} -> ${next} (${kind})`);
const branch = `chore/version-${next}`;
git('switch', '-q', '-c', branch);
if (spawnSync(`npm version ${next} --no-git-tag-version`, { shell: true, stdio: 'inherit' }).status !== 0) { git('switch', '-q', 'main'); stop('npm version failed'); }
git('commit', '-qam', message(`version ${next} (tools/release.mjs; docs/versions.md)`));
git('switch', '-q', 'main');
git('merge', '--no-ff', '-q', branch, '-m', message(`Merge branch '${branch}'`));
git('branch', '-q', '-d', branch);
git('tag', '-a', `v${next}`, '-m', `${next} (tools/release.mjs)`);
console.log(`ok: ${git('log', '--oneline', '-1')}, tag v${next}`);

step(`the page on ${SITE}`);
if (node('tools/deploy.mjs', 'page', '--env', envPath) !== 0) stop('the upload failed');
// The site must serve exactly the page just built (dist-public, tools/deploy.mjs page): index.html and its script
// byte for byte (until 2026-11-19: "the version text is somewhere in the script"). index.html keeps its name, and one.com
// served a replaced file minutes old at times (2026-11-15), so it is read again for up to 3 minutes.
{
  const sha = b => createHash('sha256').update(b).digest('hex');
  const localHtml = readFileSync('dist-public/index.html');
  const js = /assets\/index-[^"']+\.js/.exec(localHtml.toString())?.[0];
  if (!js) stop('no script named in dist-public/index.html');
  let same = false, why = '';
  for (let i = 0; i < 10 && !same; i++) {
    if (i) await new Promise(r => setTimeout(r, 20000));
    try {
      const html = Buffer.from(await (await fetch(`${SITE}/`, { cache: 'no-store' })).arrayBuffer());
      const code = Buffer.from(await (await fetch(`${SITE}/${js}`, { cache: 'no-store' })).arrayBuffer());
      same = sha(html) === sha(localHtml) && sha(code) === sha(readFileSync(`dist-public/${js}`));
      why = same ? '' : 'its index.html or script differs from the one just built';
    } catch (e) { why = `the site could not be read: ${e.message}`; }
  }
  if (!same) stop(`${SITE} doesn't serve the page just built (${why})`);
  console.log(`ok: ${SITE} serves exactly the page just built (${next}; index.html and ${js})`);
}

if (app && !publicApp) {
  step('the app without a key');
  if (node('tools/apk.mjs', '--public') !== 0) stop('the app build failed');
  console.log(`ok: dist/sparat-${next}.apk: the session sends it to Max as a file`);
}
if (publicApp) {
  step('the app for others');
  if (node('tools/apk.mjs', '--store', '--env', envPath) !== 0) stop('the app build failed');
  const built = JSON.parse(readFileSync('dist/app-built.json', 'utf8'));
  if (built.version !== next) stop(`dist/app-built.json is ${built.version}, not ${next}`);
  // Recorded on a branch of its own, merged (never straight onto main): the app, and the first time the lock.
  const rb = `chore/app-${next}`;
  git('switch', '-q', '-c', rb);
  const RA = 'tools/released-apps.json';
  const ra = existsSync(RA) ? JSON.parse(readFileSync(RA, 'utf8')) : { about: 'Every app given to others (tools/release.mjs --public-app): its version, commit and the map tiles it asks for (tiles/<date>/ on the site: never removed while such an app may be installed).', apps: [] };
  ra.apps.push({ version: next, commit: git('rev-parse', '--short', 'HEAD'), tiles: built.tiles, at: new Date().toISOString() });
  writeFileSync(RA, JSON.stringify(ra, null, 1) + '\n');
  git('add', RA);
  if (firstPublic) {
    formats.enforced = true;
    formats.releasedFrom = `v${next}`;
    writeFileSync('tools/file-formats.json', JSON.stringify(formats, null, 1) + '\n');
    git('add', 'tools/file-formats.json');
  }
  git('commit', '-qm', message(`the app ${next} given to others: recorded (${RA})${firstPublic ? `; the files' lock on (enforced, releasedFrom v${next})` : ''}`));
  git('switch', '-q', 'main');
  git('merge', '--no-ff', '-q', rb, '-m', message(`Merge branch '${rb}'`));
  git('branch', '-q', '-d', rb);
  console.log(`ok: dist/sparat-${next}.apk, release-signed; recorded${firstPublic ? `; the files' lock is ON from v${next}: from now on a break in the files fails the check` : ''}`);
}

step('the push');
if (!existsSync('docs/kit/push.mjs')) console.log('note: docs/kit/push.mjs is not here: not pushed');
else if (node('docs/kit/push.mjs') !== 0) stop('the push stopped (its searches found something, or git failed): tell Max');

step('the Linux PC');
linuxReport();
console.log(`\nrelease ${next} done. Left for the session: the ${next} section in docs/versions.md${app ? `, sending dist/sparat-${next}.apk` : ''}${partly.length ? `, telling Max what was only partly checked (${partly.join(', ')}: the lines after step 2)` : ''}.`);

// The Linux PC: the package is made (tools/pack-linux.mjs) and its manifest (every file with its fingerprint: code,
// libraries, service files, the sparat command) compared with the one recorded for what runs there
// (data/site/linux.json, written by --linux-done). Exact: a library-only change or a removed file counts too (until
// 2026-11-19 only git changes to the code files were compared). Then his commands: copy, sparat update.
function linuxReport(out = 'dist-linux') {
  const rec = existsSync(RECORD) ? JSON.parse(readFileSync(RECORD, 'utf8')) : null;
  if (node('tools/pack-linux.mjs', '--out', out) !== 0) stop('the Linux package could not be made');
  const man = JSON.parse(readFileSync(`${out}/sparat/MANIFEST.json`, 'utf8'));
  const old = rec?.files ?? null;
  const changed = old ? [...new Set([...Object.keys(man.files), ...Object.keys(old)])].filter(f => man.files[f] !== old[f]).sort() : null;
  if (changed && !changed.length) { console.log(`Linux PC: nothing to do (it runs ${rec.version}, ${rec.commit}; every file of the package the same)`); return; }
  console.log(changed ? `Linux PC: ${changed.length} file(s) differ from what runs there (${rec.version}, ${rec.commit}): ${changed.slice(0, 8).join(', ')}${changed.length > 8 ? ' …' : ''}`
    : `Linux PC: it runs ${rec?.version ?? 'a version'} from before the manifests (installed by hand): the whole package goes, and the sparat command once`);
  const tar = `sparat-${man.version}.tar.gz`, host = cfg.LINUX_HOST ?? '<user>@<Linux PC>';
  console.log(`His commands (each explained to him first):
  on this PC:    scp ${join(process.cwd(), 'dist-linux', tar)} ${join(process.cwd(), 'dist-linux', `${tar}.sha256`)} ${host}:~/
  on the Linux PC:${old ? '' : `
    (once) tar -xzf ~/${tar} sparat/sparat && sudo install -m 755 sparat/sparat /usr/local/bin/sparat && rm -r sparat`}
    sudo sparat update ~/${tar}
    sparat status
  then (the session): node tools/release.mjs --linux-done`);
}
