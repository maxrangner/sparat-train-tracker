// The rule texts tools/deploy.mjs puts on the web host (the .htaccess files), read without connecting anywhere
// (2026-12-05, v1 review r8-6): `node tools/deploy.mjs rules` prints them and stops before any settings are read.
// Holds: the four safety headers are in the site's root rules and in the paused rules that replace them (the folders
// below inherit the root's); every Header line sits inside <IfModule mod_headers.c>; every block is closed; the
// redirect to https, the paused 503 and the count's folders (count/i.php's own, its day files shut) are as they were;
// no rule text names PHP.
// Run: node tools/deploy-rules-check.mjs     exit code 0: all hold; 1: one failed. A second, offline.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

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

console.log(failed ? `deploy-rules-check FAILED (${failed})` : 'deploy-rules-check ok');
process.exit(failed ? 1 : 0);
