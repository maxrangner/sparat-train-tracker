// The rule texts tools/deploy.mjs puts on the web host (the .htaccess files), read without connecting anywhere
// (2026-12-05, v1 review r8-6): `node tools/deploy.mjs rules` prints them and stops before any settings are read.
// Holds: the four safety headers are in the site's root rules and in the paused rules that replace them (the folders
// below inherit the root's); every Header line sits inside <IfModule mod_headers.c>; every block is closed; the
// redirect to https, the paused 503 and the count's folders (count/i.php's own, its day files shut) are as they were;
// no rule text names PHP.
// Since 2026-12-05 also the two pieces of the run that deploy.mjs exports, tried against a pretend web host (below,
// "A file into place" and "Files that left the page"): a file goes into place without the one that was there ever
// being deleted first, also when the host refuses to rename over a file and when the line drops half-way (v1
// review, Codex's point 6); a file that left the page and came back has no old "left" stamp (r7-11). Importing
// deploy.mjs reads no settings and connects nowhere (it runs only as the started script).
// Run: node tools/deploy-rules-check.mjs     exit code 0: all hold; 1: one failed. A second, offline.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { intoPlace, leftThePage } from './deploy.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
let failed = 0;
const ok = (c, what, more = '') => { if (!c) failed++; console.log(`${c ? 'ok  ' : 'FAIL'} ${what}${c || !more ? '' : `\n     ${more}`}`); };

const r = spawnSync(process.execPath, ['tools/deploy.mjs', 'rules'], { cwd: ROOT, encoding: 'utf8' });
let rules = null;
try { rules = JSON.parse(r.stdout); } catch { /* not the rules */ }
ok(r.status === 0 && rules && typeof rules.root === 'string' && typeof rules.paused === 'string',
  '`deploy.mjs rules` prints the rule texts (no settings file, no connection)', `exit ${r.status}: ${(r.stdout + r.stderr).slice(0, 200)}`);
if (!rules) { console.log('deploy-rules-check FAILED (1)'); process.exit(1); }

const lines = t => t.split('\n').map(l => l.trim());
const SAFE = [
  'Header always set Strict-Transport-Security "max-age=31536000"',   // (no includeSubDomains, no preload: a subdomain of the owner's other site)
  'Header always set X-Content-Type-Options "nosniff"',
  'Header always set Referrer-Policy "strict-origin-when-cross-origin"',
  'Header always set X-Frame-Options "SAMEORIGIN"',
];
for (const k of ['root', 'paused']) {
  const missing = SAFE.filter(l => !lines(rules[k]).includes(l));
  ok(!missing.length, `${k}: the four safety headers, on every answer (always)`, `missing: ${missing.join(' | ')}`);
}
for (const [k, text] of Object.entries(rules)) {
  // Every Header line inside <IfModule mod_headers.c> (a host without the module must not answer 500), blocks closed in order.
  const open = [];
  let bad = '';
  for (const l of lines(text)) {
    const o = /^<([A-Za-z]+)[\s>]/.exec(l), c = /^<\/([A-Za-z]+)>$/.exec(l);
    if (c) { if (open.pop() !== c[1]) bad ||= `closes ${c[1]} out of order`; }
    else if (o) open.push(o[1] === 'IfModule' && !l.includes('mod_headers.c') ? 'IfModule?' : o[1]);
    else if (/^Header\s/.test(l) && !open.includes('IfModule')) bad ||= `outside mod_headers: ${l}`;
  }
  if (open.length) bad ||= `not closed: ${open.join(', ')}`;
  ok(!bad, `${k}: every Header line inside <IfModule mod_headers.c>, every block closed`, bad);
  const live = lines(text).filter(l => !l.startsWith('#')).join('\n');   // (the comments may name count/i.php)
  ok(!/php/i.test(live) && !/includeSubDomains|preload|Content-Security-Policy/i.test(live), `${k}: no PHP rule, no includeSubDomains, preload or Content-Security-Policy`);
}
// What was there before stays.
const has = (k, ...ls) => ls.every(l => lines(rules[k]).includes(l));
const HTTPS = ['RewriteEngine On', 'RewriteCond %{HTTPS} !=on', 'RewriteCond %{HTTP:X-Forwarded-Proto} !=https', 'RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [R=301,L]'];
ok(has('root', ...HTTPS, 'Options -Indexes', 'DirectoryIndex index.html', 'Header always set X-Robots-Tag "noindex, nofollow"', 'Header set Cache-Control "no-cache"', 'Header set Cache-Control "public, max-age=3600"'),
  'root: https, no listing, noindex and the cache rules as before');
ok(has('paused', ...HTTPS, 'ErrorDocument 503 /paused.html', 'RewriteRule ^paused\\.html$ - [L]', 'RewriteRule ^ - [R=503,L]', 'Header always set Cache-Control "no-store"', 'Header always set Retry-After "3600"')
  && rules.paused.includes('Spårat is PAUSED'), 'paused: 503 with paused.html, never kept, its mark for the page run');
ok(rules.count === "# Spårat's viewer count (tools/deploy.mjs, count/i.php): no listing, never cached\nOptions -Indexes\n<IfModule mod_headers.c>\nHeader always set Cache-Control \"no-store\"\n</IfModule>\n"
  && rules.days === "# Spårat's viewer count: the day files are read only by the fetcher over SFTP\nRequire all denied\n", "count/ and count/days/: i.php's folder rules unchanged, the day files shut");
// The folders below must not set one of the four themselves (theirs would replace the root's there).
const own = ['hour', 'assets', 'tiles', 'count', 'days'].filter(k => /Strict-Transport-Security|X-Content-Type-Options|Referrer-Policy|X-Frame-Options/.test(rules[k] ?? ''));
ok(['hour', 'assets', 'tiles', 'count', 'days'].every(k => typeof rules[k] === 'string') && !own.length, "the folders' own rules leave the four to the root's", own.join(', '));

// --- A file into place (deploy.mjs intoPlace), against a pretend web host ---
// The host: its files, and what it takes. posix: it knows OpenSSH's posix rename; over: a plain rename may land on
// a file that is there (one.com: no, measured 2026-11-15). refuse(request, from, to, nth): a refusal put in by the
// case. cut(request, from, to): the line drops right after the answer to that request. The host takes requests in
// the order they were sent; one already sent when the line drops still reaches it and is carried out, its answer
// lost; one made after never reaches it. `empty`: after which requests the real name held no file.
const TO = '/webroots/x/index.html', TMP = `${TO}.up-1.tmp`;
const err = (message, code) => Object.assign(new Error(message), { code });
function host({ posix = false, over = false, refuse = () => false, cut = () => false, old = 'OLD' } = {}) {
  const files = new Map([[TMP, 'NEW'], ...(old === null ? [] : [[TO, old]])]);
  const h = { files, empty: [], asked: [], down: false };
  let line = Promise.resolve(), nth = 0;
  const carryOut = (fn, a, b) => {
    if (refuse(fn, a, b, ++nth)) throw err('Operation failed', 4);
    if (fn === 'ext_openssh_rename' && !posix) throw err('Server does not support this extended request');
    if (fn === 'ext_openssh_rename' || fn === 'rename') {
      if (!files.has(a)) throw err('No such file', 2);
      if (fn === 'rename' && files.has(b) && !over) throw err('Operation failed', 4);
      files.set(b, files.get(a)); files.delete(a);
    } else if (fn === 'unlink') { if (!files.delete(a)) throw err('No such file', 2); }
    else throw err(`the pretend host knows no ${fn}`);
  };
  h.call = (fn, a, b) => {
    if (h.down) return Promise.reject(err('the line is down'));
    const answer = line.then(() => {
      let e = null;
      try { carryOut(fn, a, b); } catch (x) { e = x; }
      h.asked.push(`${fn} ${a.slice(TO.length) || '(real)'}${b ? ` -> ${b.slice(TO.length) || '(real)'}` : ''}`);
      if (!files.has(TO)) h.empty.push(h.asked.at(-1));
      const lost = h.down;
      if (cut(fn, a, b)) h.down = true;
      if (lost) throw err('the line is down');
      if (e) throw e;
    });
    line = answer.catch(() => {});
    return answer;
  };
  return h;
}
const place = async h => { try { await intoPlace(h.call, TMP, TO); return null; } catch (e) { return e; } };
const isAside = p => p.startsWith(`${TO}.old-`);
const left = h => [...h.files.keys()].filter(p => p !== TO).map(p => p.slice(TO.length));
const says = h => `asked: ${h.asked.join('; ')}; real name: ${h.files.get(TO) ?? 'nothing'}; beside it: ${left(h).join(', ') || 'nothing'}`;
{
  let h = host({ posix: true }), e = await place(h);
  ok(!e && h.files.get(TO) === 'NEW' && !h.empty.length && !left(h).length, 'into place, a host with the posix rename: one step, the real name never empty', says(h));
  h = host({ over: true }); e = await place(h);
  ok(!e && h.files.get(TO) === 'NEW' && !h.empty.length && !left(h).length, 'into place, no posix rename but a plain rename over the file: the real name never empty', says(h));
  h = host({ old: null }); e = await place(h);
  ok(!e && h.files.get(TO) === 'NEW' && !left(h).length && !h.asked.some(a => a.includes('.old-')), 'into place, a new file on a host that refuses both: the plain rename is all it takes, nothing moved aside', says(h));
  h = host(); e = await place(h);
  ok(!e && h.files.get(TO) === 'NEW' && !left(h).length && h.empty.length === 1 && !h.asked.includes('unlink (real)'),
    'into place, a host that refuses both: the old file moved aside, never deleted first; the new one in, the real name empty for one step only', says(h));
  // The line drops right after the old file was moved aside: the rename had left with it, so the host has both.
  h = host({ cut: (fn, a, b) => fn === 'rename' && isAside(b) }); e = await place(h);
  ok(h.files.get(TO) === 'NEW' && [...h.files.keys()].some(isAside) && e,
    'into place, the line drops right after the old file left the real name: the real name holds the new file, the old one is kept beside it, the run stops', `${says(h)}; ${e ? e.message : 'no error'}`);
  // (The pretend host does show the fault: the order until 2026-12-05, delete, wait for the answer, then rename.)
  h = host({ cut: fn => fn === 'unlink' });
  try { await h.call('ext_openssh_rename', TMP, TO); } catch { try { await h.call('unlink', TO); } catch { /* */ } try { await h.call('rename', TMP, TO); } catch { /* */ } }
  ok(!h.files.has(TO), '(the pretend host: with the old order, delete then rename, the same drop leaves the real name empty)', says(h));
  // The line drops before anything was moved (right after the plain rename was refused).
  h = host({ cut: (fn, a, b) => fn === 'rename' && a === TMP && b === TO }); e = await place(h);
  ok(e && h.files.get(TO) === 'OLD' && /untouched/.test(e.message), 'into place, the line drops before anything moved: the old file is in place, the run stops', `${says(h)}; ${e ? e.message : 'no error'}`);
  // The rename refused once after the old file was moved aside (request 4: posix, plain, aside, rename): tried again.
  h = host({ refuse: (fn, a, b, nth) => nth === 4 }); e = await place(h);
  ok(!e && h.files.get(TO) === 'NEW' && !left(h).length, 'into place, the rename refused once after the old file was moved aside: tried again, the new file in place', `${says(h)}; ${e ? e.message : ''}`);
  // The rename refused every time: the old file comes back, the run stops.
  h = host({ refuse: (fn, a, b) => fn === 'rename' && a === TMP }); e = await place(h);
  ok(e && h.files.get(TO) === 'OLD' && !left(h).length && /back in place/.test(e.message), 'into place, the rename refused every time: the old file is back under the real name, the run stops with the error', `${says(h)}; ${e ? e.message : 'no error'}`);
}

// --- Files that left the page (deploy.mjs leftThePage): kept a day after they left, a stamp only while gone ---
{
  const H = 3600e3, t0 = Date.UTC(2026, 11, 1), page = (...n) => new Set(['index.html', ...n]);
  const record = { files: {}, gone: {} };
  // Release B: x.js leaves the page.
  let r = leftThePage(record, page('y.js'), ['index.html', 'x.js', 'y.js'], t0);
  ok(r.wait.join() === 'x.js' && !r.drop.length && record.gone['x.js'] === t0, 'left the page: a file the new page no longer has is kept, stamped with when it left');
  // Release C, two hours later: x.js is back, unchanged.
  r = leftThePage(record, page('x.js', 'y.js'), ['index.html', 'x.js', 'y.js'], t0 + 2 * H);
  ok(!r.wait.length && !r.drop.length && !('x.js' in record.gone), 'left the page: a file that is in the page again loses its stamp', JSON.stringify(record.gone));
  // Release D, a week later: x.js leaves again. Kept a day from now, not deleted on the stamp of release B.
  r = leftThePage(record, page('y.js'), ['index.html', 'x.js', 'y.js'], t0 + 170 * H);
  ok(r.wait.join() === 'x.js' && !r.drop.length && record.gone['x.js'] === t0 + 170 * H, 'left the page: gone, back, gone again a week later: kept a day from the second leaving, not deleted at once', JSON.stringify(r));
  // The next runs: still kept within the day, deleted after it; a file of the page never.
  r = leftThePage(record, page('y.js'), ['index.html', 'x.js', 'y.js'], t0 + 190 * H);
  const r2 = leftThePage(record, page('y.js'), ['index.html', 'x.js', 'y.js'], t0 + 195 * H);
  ok(r.wait.join() === 'x.js' && !r.drop.length && r2.drop.join() === 'x.js' && !r2.wait.length, 'left the page: kept for a day (20 h: kept; 25 h: deleted), the page\'s own files never', JSON.stringify([r, r2]));
}

console.log(failed ? `deploy-rules-check FAILED (${failed})` : 'deploy-rules-check ok');
process.exit(failed ? 1 : 0);
