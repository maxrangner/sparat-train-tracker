// The Linux PC's `sparat` command (linux/sparat) on a pretend Linux (batch 2, 2026-11-19; TODO 25, 33): a folder
// stands for /, little scripts stand for systemctl and journalctl. Cases: a first update over a version without a
// manifest; a broken package (a file changed after packing) refused with nothing touched; a wrong fingerprint refused;
// a service that won't start: back to the previous version by itself; `sparat back` and back again; status; an update
// ended by a signal after the services were stopped (at the stop, between the moves), and what a power cut leaves.
// Needs bash, tar, sha256sum (Git Bash on Windows, any Linux). About 20 s, offline.
// Run: node tools/linux-update-check.mjs     exit code 0: all hold; 1: one failed; skipped without bash.
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync, statSync, cpSync, renameSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { join, relative, delimiter } from 'node:path';
import { tmpdir } from 'node:os';

const bash = spawnSync('bash', ['-c', 'command -v tar sha256sum cmp >/dev/null && echo ok'], { encoding: 'utf8' });
if (bash.status !== 0 || !bash.stdout.includes('ok')) { console.log('linux-update-check: no bash with tar, sha256sum and cmp here: skipped'); process.exit(3); }   // (3: not checked; tools/check.mjs)
const posix = p => p.replaceAll('\\', '/').replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`);

const T = join(tmpdir(), `sparat-update-check-${process.pid}`);
rmSync(T, { recursive: true, force: true });
const ROOT = join(T, 'root'), PKG = join(T, 'pkg');
mkdirSync(join(ROOT, 'opt/sparat'), { recursive: true });
mkdirSync(join(ROOT, 'etc/systemd/system'), { recursive: true });
mkdirSync(join(ROOT, 'usr/local/bin'), { recursive: true });
// systemctl / journalctl stand-ins: they log what they are asked; a service "runs" unless the running version's
// fetcher holds the word BROKEN.
const LOG = join(T, 'systemctl.log');
// (cut-at-stop: the stand-in ends the script that called it right after the stop, as a closed terminal or Ctrl-C would)
writeFileSync(join(T, 'systemctl'), `#!/bin/bash\necho "$*" >> "${posix(LOG)}"\n` +
  `if [ "$1" = stop ] && [ -f "${posix(T)}/cut-at-stop" ]; then rm -f "${posix(T)}/cut-at-stop"; kill -TERM $PPID; fi\n` +
  `if [ "$1" = is-active ]; then grep -q BROKEN "${posix(ROOT)}/opt/sparat/fetcher/main.mjs" 2>/dev/null && exit 3; exit 0; fi\nexit 0\n`);
writeFileSync(join(T, 'journalctl'), '#!/bin/bash\necho "(the fetcher\'s log)"\n');

// A package as tools/pack-linux.mjs makes it: sparat/ with the start files, the service files, the script and a manifest.
function pack(version, { change = null, broken = false } = {}) {
  const dir = join(PKG, version, 'sparat');
  rmSync(join(PKG, version), { recursive: true, force: true });
  const put = (f, s) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), s); };
  put('fetcher/main.mjs', `// fetcher ${version}${broken ? ' BROKEN' : ''}\nexport const v = 1;\n`);
  for (const f of ['fetcher/self-check.mjs', 'monitor/main.mjs', 'monitor/top.mjs']) put(f, `// ${f} ${version}\n`);
  put('fetcher/sparat-fetcher.service', `[Service]\nExecStart=/usr/bin/node /opt/sparat/fetcher/main.mjs # ${version}\n`);
  put('monitor/sparat-monitor.service', '[Service]\nExecStart=/usr/bin/node /opt/sparat/monitor/main.mjs\n');
  put('node_modules/ssh2/index.js', 'module.exports = {};\n');
  cpSync('linux/sparat', join(dir, 'sparat'));
  const files = {};
  (function walk(d) { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else files[relative(dir, p).replaceAll('\\', '/')] = createHash('sha256').update(readFileSync(p)).digest('hex'); } })(dir);
  put('MANIFEST.json', JSON.stringify({ version, commit: `c${version.replaceAll('.', '')}`, made: '2026-11-19T00:00:00Z', files }));
  if (change) put(change, '// changed after packing\n');
  const tar = join(PKG, `sparat-${version}.tar.gz`);
  spawnSync('tar', ['-czf', posix(tar), '-C', posix(join(PKG, version)), 'sparat'], { shell: false });
  writeFileSync(`${tar}.sha256`, `${createHash('sha256').update(readFileSync(tar)).digest('hex')}  sparat-${version}.tar.gz\n`);
  return tar;
}
const runWith = (more, ...args) => {
  const r = spawnSync('bash', [posix('linux/sparat'), ...args.map(a => (a.includes(':') || a.includes('\\') ? posix(a) : a))], {
    encoding: 'utf8', env: { ...process.env, SPARAT_ROOT: posix(ROOT), SPARAT_SYSTEMCTL: posix(join(T, 'systemctl')), SPARAT_JOURNALCTL: posix(join(T, 'journalctl')), SPARAT_SETTLE: '0', ...more } });
  return { code: r.status, out: (r.stdout ?? '') + (r.stderr ?? '') };
};
const run = (...args) => runWith({}, ...args);
// The version in a folder under the pretend / ('nothing': the folder or its fetcher is missing).
const versionIn = dir => { try { return readFileSync(join(ROOT, dir, 'fetcher/main.mjs'), 'utf8').match(/fetcher (\S+)/)?.[1] ?? '?'; } catch { return 'nothing'; } };
const running = () => versionIn('opt/sparat');
let failed = 0;
const ok = (good, what, out = '') => { console.log(`${good ? 'ok  ' : 'FAIL'} ${what}`); if (!good) { failed++; if (out) console.log(out.split('\n').map(l => `     ${l}`).join('\n')); } };

// The Linux PC as installed by hand (0.6.1, no manifest, no script).
writeFileSync(join(ROOT, 'opt/sparat/fetcher.txt'), 'x');
mkdirSync(join(ROOT, 'opt/sparat/fetcher'), { recursive: true });
writeFileSync(join(ROOT, 'opt/sparat/fetcher/main.mjs'), '// fetcher 0.6.1\n');

let r = run('update', pack('0.7.0'));
ok(r.code === 0 && running() === '0.7.0' && existsSync(join(ROOT, 'usr/local/bin/sparat')) && existsSync(join(ROOT, 'etc/systemd/system/sparat-fetcher.service'))
  && readFileSync(LOG, 'utf8').includes('daemon-reload'), 'update 0.6.1 -> 0.7.0: running, service files handed over, the command installed', r.out);
writeFileSync(LOG, '');
r = run('update', pack('0.7.1', { change: 'fetcher/self-check.mjs' }));
ok(r.code !== 0 && running() === '0.7.0' && !readFileSync(LOG, 'utf8').includes('stop'), 'a package changed after packing: refused, nothing stopped, 0.7.0 still runs', r.out);
const bad = pack('0.7.2');
writeFileSync(`${bad}.sha256`, `${'0'.repeat(64)}  x\n`);
r = run('update', bad);
ok(r.code !== 0 && running() === '0.7.0' && /fingerprint/.test(r.out), 'a wrong fingerprint: refused, 0.7.0 still runs', r.out);
r = run('update', pack('0.7.3', { broken: true }));
ok(r.code !== 0 && running() === '0.7.0' && /previous version runs again/.test(r.out), 'a version whose service won\'t start: back to 0.7.0 by itself', r.out);
r = run('update', pack('0.7.4'));
ok(r.code === 0 && running() === '0.7.4', 'update 0.7.0 -> 0.7.4', r.out);
r = run('back');
ok(r.code === 0 && running() === '0.7.0', 'sparat back: 0.7.0 again', r.out);
r = run('back');
ok(r.code === 0 && running() === '0.7.4', 'sparat back again: 0.7.4 again', r.out);
r = run('status');
ok(r.code === 0 && /running 0\.7\.4 \(c074\)/.test(r.out) && /sparat-fetcher: running/.test(r.out) && /kept for sparat back: 0\.7\.0/.test(r.out), 'sparat status: version, services, the kept one, the log', r.out);
r = run('update', join(T, 'nothing.tar.gz'));
ok(r.code !== 0 && running() === '0.7.4', 'no such package: refused', r.out);

// An update cut off after the services were stopped (2026-12-05, v1 review r7-13): the terminal closed, Ctrl-C, or an
// error mid-way. Nothing started the services again (systemd does not start what was stopped by hand, and the monitor
// was stopped too), and cut between the two moves /opt/sparat was missing: the next `sparat update` deleted
// /opt/sparat.swap, the only copy of the version that ran. Here the script is ended by a signal at a chosen point:
// right after the stop (the systemctl stand-in), or right after its Nth move of a folder (a stand-in for mv, first on
// the path, that does the move and then ends the script that called it).
{
  const BIN = join(T, 'bin'), COUNT = join(T, 'mv-count'), CUT = join(T, 'cut-after-mv');
  mkdirSync(BIN);
  const realMv = spawnSync('bash', ['-c', 'command -v mv'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(join(BIN, 'mv'), `#!/bin/bash\n"${realMv}" "$@"; code=$?\n` +
    `n=$(( $(cat "${posix(COUNT)}" 2>/dev/null || echo 0) + 1 )); echo "$n" > "${posix(COUNT)}"\n` +
    `if [ "$n" = "$(cat "${posix(CUT)}" 2>/dev/null)" ]; then rm -f "${posix(CUT)}"; kill -HUP $PPID; fi\nexit $code\n`, { mode: 0o755 });
  const pathKey = Object.keys(process.env).find(k => k.toUpperCase() === 'PATH') ?? 'PATH';
  const cutRun = (...args) => runWith({ [pathKey]: `${BIN}${delimiter}${process.env[pathKey]}` }, ...args);
  const startedAfterStop = () => { const l = readFileSync(LOG, 'utf8'); return l.includes('stop sparat-fetcher') && l.lastIndexOf('start sparat-fetcher') > l.lastIndexOf('stop sparat-fetcher'); };
  const swapLeft = () => existsSync(join(ROOT, 'opt/sparat.swap'));
  const state = () => `running ${running()}, kept ${versionIn('opt/sparat-old')}, a .swap folder: ${swapLeft()}; systemctl was asked: ${readFileSync(LOG, 'utf8').trim().split('\n').join(' | ')}`;

  writeFileSync(LOG, ''); writeFileSync(join(T, 'cut-at-stop'), '');
  r = cutRun('update', pack('0.7.5'));
  ok(r.code !== 0 && running() === '0.7.4' && startedAfterStop() && !swapLeft() && /started again/.test(r.out),
    `an update ended right after the services were stopped: 0.7.4 in place, both started again`, `${r.out}\n${state()}`);
  // The moves of an update: 1 the new version into /opt/sparat-old, 2 the running one aside, 3 the new one in, 4 the old one kept.
  for (const [n, what] of [[2, 'between the two moves (/opt/sparat was missing)'], [3, 'after the new version was moved in, the old one still aside']]) {
    writeFileSync(LOG, ''); writeFileSync(COUNT, '0'); writeFileSync(CUT, String(n));
    r = cutRun('update', pack('0.7.5'));
    ok(r.code !== 0 && running() === '0.7.4' && versionIn('opt/sparat-old') === '0.7.5' && startedAfterStop() && !swapLeft() && /started again/.test(r.out),
      `an update ended ${what}: 0.7.4 put back and started again, the new version kept beside it`, `${r.out}\n${state()}`);
  }
  writeFileSync(LOG, '');
  r = run('update', pack('0.7.5'));
  ok(r.code === 0 && running() === '0.7.5' && versionIn('opt/sparat-old') === '0.7.4', `and the same update run again goes through`, `${r.out}\n${state()}`);
  // A cut no script can answer (the power, kill -9): /opt/sparat missing, the version that ran left in /opt/sparat.swap.
  // The next update puts it back first instead of deleting it.
  const aside = from => { try { renameSync(join(ROOT, from), join(ROOT, 'opt/sparat.swap')); return true; } catch { return false; } };   // (false: not there to move, an earlier case failed)
  let moved = aside('opt/sparat');
  writeFileSync(LOG, '');
  r = run('update', pack('0.7.6'));
  ok(moved && r.code === 0 && running() === '0.7.6' && versionIn('opt/sparat-old') === '0.7.5' && !swapLeft(),
    `after a power cut between the two moves, the next update finds the version that ran, puts it back and updates from it`, `${r.out}\n${state()}`);
  // ... and cut after the second move: the new one in place, the old one still aside: kept for `sparat back`.
  moved = aside('opt/sparat-old');
  writeFileSync(LOG, '');
  r = run('back');
  ok(moved && r.code === 0 && running() === '0.7.5' && versionIn('opt/sparat-old') === '0.7.6' && !swapLeft(),
    `after a power cut with the old version still aside, sparat back finds it and goes back to it`, `${r.out}\n${state()}`);
}

rmSync(T, { recursive: true, force: true });
console.log(failed ? `linux-update-check FAILED (${failed})` : 'linux-update-check ok');
process.exit(failed ? 1 : 0);
