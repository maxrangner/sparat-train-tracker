// Spårat's Cloudflare setup (docs/cloudflare-move.md, step 2; Max's yes 2026-12-07): everything at Cloudflare that
// the page, the fetcher's files and the cost guards need, made from this one script, safe to run again.
//   node tools/cloudflare.mjs apply   --env D:/dev/sparat-site.env   make or update everything (below)
//   node tools/cloudflare.mjs state   --env ...                      what is paused, the guard, the addresses
//   node tools/cloudflare.mjs pause|resume site|dev|dev-light --env ...   the "paused" page on or off for that part
//   node tools/cloudflare.mjs guard open [--month]|test --env ...    open the doors the guard shut (--month: and give the
//                                                                    month 2 million reads more) / make it shut them once
//   node tools/cloudflare.mjs check   --env ...                      step 2's test (test files, removed afterwards); refused once the site is up
//   node tools/cloudflare.mjs www     --env ...                      only the www.spårat.app forward (apply does it too)
//   node tools/cloudflare.mjs probe   --env ...                      reads only: asks the live addresses for names that are
//                                                                    ours (let through) and made-up ones (turned away, 403)
// The settings file holds CF_API_TOKEN ("Spårat setup") and CF_GUARD_TOKEN ("Spårat guard"), put there by Max.
// apply writes R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY into it: the S3 keys of the setup token
// (Cloudflare's rule, developers.cloudflare.com/r2/api/tokens: the key id is the token's id, the secret the SHA-256
// of its value).
// apply, in this order, so nothing is public before it is guarded:
//   1. the D1 database "sparat" and its guard table; the guard Worker "sparat-guard" and its 5-minute timer; the count's
//      tables, its key (COUNT_SECRET, COUNT_URL into the env file) and its Worker "sparat-count" at count.spårat.app;
//   2. the zone's custom rules (the guard's block rule, off unless it is shut; the junk rules), the speed limit, the
//      cache rule, the URL rules (index.html, paused), the header rules, Always Use HTTPS, Smart Tiered Cache;
//   3. the buckets "sparat" and "sparat-data", then their addresses spårat.app and data.spårat.app.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { settingsIn } from './key-search.mjs';
import { createR2, SITE_BUCKET, DATA_BUCKET } from '../fetcher/r2.mjs';
import { TABLES as COUNT_TABLES } from '../count/worker.mjs';
import { extraFor, MONTH_EXTRA } from '../guard/worker.mjs';
import { KINDS } from '../fetcher/upload.mjs';
import { PAGE_FILES, PAGE_DIRS, SUBS } from './deploy.mjs';

const args = process.argv.slice(2);
const arg = n => { const i = args.indexOf(n); return i < 0 ? null : args[i + 1]; };
const USAGE = 'usage: node tools/cloudflare.mjs apply|www|state|probe|check|pause <part>|resume <part>|guard open [--month]|test --env <settings file>';
const mode = args[0];
const envPath = arg('--env');
if (!envPath || !['apply', 'www', 'state', 'probe', 'check', 'pause', 'resume', 'guard'].includes(mode)) { console.log(USAGE); process.exit(2); }

export const ZONE = 'xn--sprat-nra.app';
export const PAGE_HOST = ZONE, DATA_HOST = `data.${ZONE}`;
const PARTS = ['site', 'dev', 'dev-light'];
// (WRITES_MONTH, R2's free million a month: the guard marks a month past it or heading past it at its pace (since
// 2026-12-09; 900,000 from 2026-12-08, which normal running, about 0.97 million a 31-day month, reached every month)
const GUARD_LIMITS = { READS_HOUR: '300000', READS_MONTH: '8000000', WRITES_HOUR: '10000', WRITES_MONTH: '1000000' };
const API = 'https://api.cloudflare.com/client/v4';

let cfg = Object.fromEntries(settingsIn(readFileSync(envPath, 'utf8')));
for (const k of ['CF_API_TOKEN', 'CF_GUARD_TOKEN']) if (!cfg[k]) { console.log(`cloudflare: ${k} is not in ${envPath}`); process.exit(2); }
const say = (...a) => console.log('cloudflare:', ...a);

async function api(method, path, body, { token = cfg.CF_API_TOKEN, ok = [] } = {}) {
  const isForm = body instanceof FormData;
  const res = await fetch(API + path, { method, headers: { Authorization: `Bearer ${token}`, ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (ok.includes(res.status)) return { status: res.status, ...j };
  if (!res.ok || j.success === false) {
    const e = new Error(`${method} ${path.replace(/[0-9a-f]{32}/g, '…')}: ${res.status} ${JSON.stringify(j.errors ?? j).slice(0, 400)}`);
    e.status = res.status; e.errors = j.errors; throw e;
  }
  return { status: res.status, ...j };
}

// The zone and account, from the token.
const zoneInfo = (await api('GET', `/zones?name=${ZONE}`)).result?.[0];
if (!zoneInfo) { say(`the token does not see ${ZONE}`); process.exit(1); }
const Z = zoneInfo.id, A = zoneInfo.account.id;

// ---------- expressions ----------
const PATH = 'http.request.uri.path';
const partExpr = {
  dev: `(${PATH} eq "/dev" or starts_with(${PATH}, "/dev/"))`,
  'dev-light': `(${PATH} eq "/dev-light" or starts_with(${PATH}, "/dev-light/"))`,
};
partExpr.site = `not (${partExpr.dev} or ${partExpr['dev-light']})`;
const onPage = `http.host eq "${PAGE_HOST}"`;
const onBoth = `http.host in {"${PAGE_HOST}" "${DATA_HOST}"}`;

// The URL rules for a set of paused parts: the paused ones show /paused.html; the index rules never match a paused
// part, so two rules never rewrite the same address.
// guardOn: the guard's own rule (last, so it wins over the others: Cloudflare's URL rules run in order, a later one
// overwrites an earlier one's change; each matches on the address as it came): while the guard has shut the doors,
// every address of the page shows /paused.html, whatever follows the ? left out, so Cloudflare keeps one copy
// (cache rule sparat-cache-paused) and a visitor costs no R2 read. Switched on and off by the guard (guard/worker.mjs).
export function urlRules(paused, guardOn = false, clearQuery = true) {
  const notPaused = paused.length ? ` and not (${paused.map(p => partExpr[p]).join(' or ')})` : '';
  return [
    { ref: 'sparat-index', description: 'Spårat: a folder address shows its index.html', action: 'rewrite',
      expression: `${onPage} and ends_with(${PATH}, "/")${notPaused}`,
      action_parameters: { uri: { path: { expression: `concat(${PATH}, "index.html")` } } } },
    { ref: 'sparat-index-sub', description: 'Spårat: /dev and /dev-light show their index.html', action: 'rewrite',
      expression: `${onPage} and ${PATH} in {"/dev" "/dev-light"}${notPaused}`,
      action_parameters: { uri: { path: { expression: `concat(${PATH}, "/index.html")` } } } },
    ...paused.map(p => ({ ref: `sparat-paused-${p}`, description: `Spårat: ${p} paused (tools/deploy.mjs pause)`, action: 'rewrite',
      expression: `${onPage} and ${partExpr[p]} and ${PATH} ne "/paused.html"`,
      action_parameters: { uri: { path: { value: '/paused.html' } } } })),
    { ref: 'sparat-guard-page', description: 'Spårat: the guard shut the doors: the page shows paused.html (guard/worker.mjs)', action: 'rewrite',
      enabled: guardOn, expression: onPage,
      action_parameters: { uri: { path: { value: '/paused.html' }, ...(clearQuery ? { query: { value: '' } } : {}) } } },
  ];
}
const guardPageOn = rules => rules?.find(r => r.ref === 'sparat-guard-page')?.enabled === true;
const pausedIn = rules => PARTS.filter(p => rules?.some(r => r.ref === `sparat-paused-${p}`));

export const SAFE_HEADERS = {
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Expose-Headers': 'Date, ETag, Content-Length, Content-Range',
};
// Search engines (since 2026-12-14, Max: the page searchable, "Beta" kept): the site's own page may be listed; the test
// pages (/dev, /dev-light), the map's tiles, the paused page and the whole data address answer "don't list" (sparat-noindex).
export const NOINDEX = 'noindex, nofollow';
export const HIDDEN = `(http.host eq "${DATA_HOST}" or (http.host eq "${PAGE_HOST}" and (starts_with(${PATH}, "/dev") or starts_with(${PATH}, "/tiles/") or ${PATH} eq "/paused.html")))`;
const set = h => Object.fromEntries(Object.entries(h).map(([k, v]) => [k, { operation: 'set', value: v }]));
const headerRules = withCode => [
  { ref: 'sparat-headers', description: 'Spårat: safety and CORS headers on every answer', action: 'rewrite',
    expression: onBoth, action_parameters: { headers: set(SAFE_HEADERS) } },
  { ref: 'sparat-noindex', description: 'Spårat: not for search engines (test pages, tiles, the paused page, the data address)', action: 'rewrite',
    expression: HIDDEN, action_parameters: { headers: set({ 'X-Robots-Tag': NOINDEX }) } },
  ...(withCode ? [{ ref: 'sparat-4xx-no-store', description: 'Spårat: a 4xx answer is kept by no browser', action: 'rewrite',
    expression: `${onBoth} and http.response.code ge 400 and http.response.code lt 500`, action_parameters: { headers: set({ 'Cache-Control': 'no-store' }) } }] : []),
];
const cacheRule = withCodes => ({ ref: 'sparat-cache', description: "Spårat: each file's own Cache-Control decides; a 4xx is never kept",
  action: 'set_cache_settings', expression: onBoth, action_parameters: { cache: true,
    edge_ttl: { mode: 'bypass_by_default', ...(withCodes ? { status_code_ttl: [{ status_code_range: { from: 400, to: 499 }, value: -1 }] } : {}) },
    browser_ttl: { mode: 'respect_origin' } } });
// The map's tiles (step 5, 2026-12-07): a tile not in the map (open sea, the other side of a border) answers 404, and
// R2 counts every 404 as a read (measured in step 2): kept a day at Cloudflare, it costs one read a day per address
// instead of one per viewer. A later cache rule wins over an earlier one for what both match. Tiles that are there:
// their own Cache-Control (a week).
const tilesCacheRule = { ref: 'sparat-cache-tiles', description: 'Spårat: a missing map tile (open sea) kept a day; tiles their own week',
  action: 'set_cache_settings', expression: `${onPage} and starts_with(${PATH}, "/tiles/")`, action_parameters: { cache: true,
    edge_ttl: { mode: 'respect_origin', status_code_ttl: [{ status_code: 404, value: 86400 }] }, browser_ttl: { mode: 'respect_origin' } } };
// The paused page kept a minute at Cloudflare (2026-12-08): while the guard has shut the doors every page address shows
// it, and each visitor must not cost an R2 read.
const pausedCacheRule = { ref: 'sparat-cache-paused', description: 'Spårat: the paused page kept a minute at Cloudflare',
  action: 'set_cache_settings', expression: `${onPage} and ${PATH} eq "/paused.html"`, action_parameters: { cache: true,
    edge_ttl: { mode: 'override_origin', default: 60 }, browser_ttl: { mode: 'respect_origin' } } };
// (Cloudflare's own block page, 403: a custom response is not on the free plan: "not entitled to use a custom response")
// What Cloudflare lets through to the buckets and the count (2026-12-08, the review of the move, Max: all picked): an
// address that can't be ours (a made-up file name, a page file with ?junk, a POST of a megabyte to the count) is
// turned away before it costs an R2 read or a Worker run. The free plan has no patterns (no regex), so names are
// told by how they start; a random name of the right kind still reaches the bucket (one read, as before; the guard
// counts it).
//   data: only the fetcher's kinds (fetcher/upload.mjs KINDS), .json, at most 48 characters, and robots.txt.
//   page: its own names (tools/deploy.mjs PAGE_FILES, PAGE_DIRS; the test pages' the same under dev/, dev-light/), the
//     map's tiles (.pbf, nothing after ?), the paused page; a ? only on the page itself (shared links: ?train=) and
//     ?v= on a .json file (the versioned ones: tracks, stopping places, map style, mask).
//   count: POST /i with exactly the 14 bytes the page sends (src/count.js: 12 letters, a space, a or s), OPTIONS /i,
//     GET /lines and GET /guard.
export const DATA_PREFIXES = [...new Set(KINDS.map(k => `/${k.replace(/\\d\\d$/, '').replace(/-?$/, '-')}`))]
  .filter((p, _, all) => !all.some(q => q !== p && p.startsWith(q)));
const inList = list => `{${list.map(x => JSON.stringify(x)).join(' ')}}`;
const pageNames = () => {
  const roots = ['', ...SUBS.map(s => `/${s}`)];
  const files = roots.flatMap(r => PAGE_FILES.map(f => `${r}/${f}`)), dirs = roots.flatMap(r => PAGE_DIRS.map(d => `${r}/${d}/`));
  // (with the index.html each is rewritten to: the custom rules see the address after the URL rules; measured
  // 2026-12-08, the probe: /?train=1234 was turned away)
  const index = ['/', '/index.html', ...SUBS.flatMap(s => [`/${s}`, `/${s}/`, `/${s}/index.html`])];
  return { files, dirs, index };
};
export function junkExpressions() {
  const { files, dirs, index } = pageNames();
  const dataOk = `(${DATA_PREFIXES.map(p => `starts_with(${PATH}, "${p}")`).join(' or ')}) and ends_with(${PATH}, ".json") and len(${PATH}) le 48`;
  const pageOk = `(${PATH} in ${inList([...index, ...files])} or ${dirs.map(d => `starts_with(${PATH}, "${d}")`).join(' or ')}`
    + ` or (starts_with(${PATH}, "/tiles/") and ends_with(${PATH}, ".pbf") and http.request.uri.query eq ""))`;
  const queryOk = `(http.request.uri.query eq "" or ${PATH} in ${inList(index)} or (starts_with(http.request.uri.query, "v=") and ends_with(${PATH}, ".json")))`;
  const countOk = `((${PATH} eq "/i" and ((http.request.method eq "POST" and any(http.request.headers["content-length"][*] eq "14")) or http.request.method eq "OPTIONS"))`
    + ` or (http.request.method eq "GET" and ${PATH} in {"/lines" "/guard"}))`;
  return {
    data: `http.host eq "${DATA_HOST}" and (not http.request.method in {"GET" "HEAD"} or http.request.uri.query ne "" or not (${dataOk} or ${PATH} eq "/robots.txt"))`,
    page: `${onPage} and (not http.request.method in {"GET" "HEAD"} or not ${pageOk} or not ${queryOk})`,
    count: `http.host eq "${COUNT_HOST}" and not ${countOk}`,
  };
}
const wafRules = guardOn => [
  // (all but the paused page: the guard's URL rule sends every page address there, and Cloudflare's rules see the
  // address as rewritten by then)
  { ref: 'sparat-guard', description: 'Spårat: the guard shut the doors (guard/worker.mjs)', action: 'block', enabled: guardOn,
    expression: `${onBoth} and not (${onPage} and ${PATH} eq "/paused.html")` },
  { ref: 'sparat-data-junk', description: 'Spårat: the data address answers only GET/HEAD of the fetcher\'s names, nothing after ?', action: 'block',
    expression: junkExpressions().data },
  { ref: 'sparat-page-junk', description: 'Spårat: the page answers only GET/HEAD of its own names; ? only on the page and ?v= on .json', action: 'block',
    expression: junkExpressions().page },
  { ref: 'sparat-count-junk', description: 'Spårat: the count answers only its three uses (POST /i of 14 bytes, GET /lines, GET /guard)', action: 'block',
    expression: junkExpressions().count },
];
// The speed limit (free plan: one rule, by address, on the path alone): the map's tiles and the page's built files
// don't count (2026-12-08, the review of the move: a school or a train's wifi opening the link together, ~80 requests
// a start each, was blocked mid-start). They are kept at Cloudflare, so a flood of them costs no R2 read; the rule
// that turns away made-up names stands before it. (Its block page is Cloudflare's own: a custom answer is not on the
// free plan.)
const RATE_FREE = ['/tiles/', '/assets/', '/map/', '/glyphs/', '/fonts/', ...SUBS.flatMap(s => ['assets', 'map', 'glyphs', 'fonts'].map(d => `/${s}/${d}/`))];
const rateRule = { ref: 'sparat-speed', description: 'Spårat: more than 300 requests in 10 s from one address (not tiles, built files): blocked for 10 s', action: 'block',
  expression: `starts_with(${PATH}, "/") and not (${RATE_FREE.map(p => `starts_with(${PATH}, "${p}")`).join(' or ')})`,
  ratelimit: { characteristics: ['cf.colo.id', 'ip.src'], period: 10, requests_per_period: 300, mitigation_timeout: 10 } };

// www.spårat.app forwards to spårat.app (Max, 2026-12-08: "www forwarding to without"): the path and the ?… kept, a
// 301. It never reaches a bucket (no R2 read); its address is a proxied AAAA to 100:: (Cloudflare's "nothing behind").
export const WWW_HOST = `www.${ZONE}`;
export const wwwRule = { ref: 'sparat-www', description: 'Spårat: www.spårat.app → spårat.app (path and query kept)', action: 'redirect',
  expression: `http.host eq "${WWW_HOST}"`, action_parameters: { from_value: { status_code: 301, preserve_query_string: true,
    target_url: { expression: `concat("https://${ZONE}", http.request.uri.path)` } } } };

const entry = phase => `/zones/${Z}/rulesets/phases/${phase}/entrypoint`;
// The URL rules for these paused parts, the guard's page rule keeping its state (on while the guard has shut the doors).
async function putUrlRules(paused) {
  const guardOn = guardPageOn(await rulesOf('http_request_transform'));
  try { await putRules('http_request_transform', urlRules(paused, guardOn)); }
  catch (e) {
    await putRules('http_request_transform', urlRules(paused, guardOn, false));
    say(`the guard's page rule without leaving out what follows ? (refused: ${e.message}): a shut site's visitor with ?… costs a read`);
  }
  say(`URL rules: index.html${paused.length ? `, paused: ${paused.join(', ')}` : ''}; the guard's page ${guardOn ? 'ON' : 'off'}`);
}
async function rulesOf(phase) { const r = await api('GET', entry(phase), undefined, { ok: [404] }); return r.status === 404 ? [] : r.result.rules ?? []; }
const putRules = (phase, rules) => api('PUT', entry(phase), { rules });

// ---------- D1 ----------
async function d1(create) {
  const list = (await api('GET', `/accounts/${A}/d1/database?name=sparat`)).result ?? [];
  let db = list.find(d => d.name === 'sparat');
  if (!db && create) { db = (await api('POST', `/accounts/${A}/d1/database`, { name: 'sparat', primary_location_hint: 'weur' })).result; say('made the database sparat'); }
  return db?.uuid;
}
const sql = async (db, text, params = []) => (await api('POST', `/accounts/${A}/d1/database/${db}/query`, { sql: text, params: params.map(String) })).result?.[0]?.results ?? [];
const GUARD_TABLE = `CREATE TABLE IF NOT EXISTS guard (id INTEGER PRIMARY KEY CHECK (id = 1), state TEXT, writes_high INTEGER, why TEXT,
  at INTEGER, last TEXT, error TEXT, test INTEGER, allow TEXT, ok_at INTEGER, writes_month INTEGER, writes_why TEXT)`;
// (the columns added since the table was first made: added to a table made before; "duplicate column" means there)
const GUARD_ADDED = ['ok_at INTEGER', 'writes_month INTEGER', 'writes_why TEXT'];

// ---------- the env file ----------
function setLines(lines) {
  let text = readFileSync(envPath, 'utf8');
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  for (const [k, v] of Object.entries(lines)) {
    const re = new RegExp(`^${k}=.*$`, 'm');
    if (re.test(text)) text = text.replace(re, `${k}=${v}`);
    else text = text.replace(/\s*$/, '') + nl + `${k}=${v}` + nl;
  }
  writeFileSync(envPath, text);
  cfg = Object.fromEntries(settingsIn(text));
}

// ---------- the guard Worker ----------
async function putGuard(db) {
  const form = new FormData();
  const bindings = [{ type: 'd1', name: 'DB', database_id: db }, { type: 'secret_text', name: 'CF_GUARD_TOKEN', text: cfg.CF_GUARD_TOKEN },
    { type: 'plain_text', name: 'ACCOUNT_ID', text: A }, { type: 'plain_text', name: 'ZONE_ID', text: Z },
    ...Object.entries(GUARD_LIMITS).map(([name, text]) => ({ type: 'plain_text', name, text }))];
  form.append('metadata', new Blob([JSON.stringify({ main_module: 'worker.mjs', compatibility_date: '2026-11-01', bindings })], { type: 'application/json' }));
  form.append('worker.mjs', new Blob([readFileSync('guard/worker.mjs')], { type: 'application/javascript+module' }), 'worker.mjs');
  await api('PUT', `/accounts/${A}/workers/scripts/sparat-guard`, form);
  // (a timer needs the account's workers.dev name: made once, a neutral one, not one from Max's login; the guard
  // itself is not on workers.dev: no address runs it)
  if ((await api('GET', `/accounts/${A}/workers/subdomain`, undefined, { ok: [404] })).status === 404) {
    await api('PUT', `/accounts/${A}/workers/subdomain`, { subdomain: 'sparat-app' }); say('the account\'s workers.dev name: sparat-app');
  }
  await api('POST', `/accounts/${A}/workers/scripts/sparat-guard/subdomain`, { enabled: false, previews_enabled: false });
  await api('PUT', `/accounts/${A}/workers/scripts/sparat-guard/schedules`, [{ cron: '*/5 * * * *' }]);
  say('the guard Worker is up, run every 5 minutes, at no address');
}

// ---------- the count Worker (docs/cloudflare-move.md step 6) ----------
// count/worker.mjs as "sparat-count" at https://count.spårat.app (a Workers custom domain; if Cloudflare refuses the
// name, a route on a proxied AAAA record 100:: instead, decided in the plan). Its tables in D1 "sparat"; its reading
// key COUNT_SECRET made once (32 random bytes) and written into the env file with COUNT_URL. Free plan: past 100,000
// requests a day it answers errors, it is never billed.
const COUNT_HOST = `count.${ZONE}`;
async function putCount(db) {
  for (const t of COUNT_TABLES) await sql(db, t);
  if (!cfg.COUNT_SECRET || cfg.COUNT_URL !== `https://${COUNT_HOST}/i`) {
    setLines({ COUNT_URL: `https://${COUNT_HOST}/i`, ...(cfg.COUNT_SECRET ? {} : { COUNT_SECRET: randomBytes(32).toString('hex') }) });
    say(`wrote COUNT_URL${cfg.COUNT_SECRET ? '' : ', COUNT_SECRET'} into ${envPath}`);
  }
  const form = new FormData();
  const bindings = [{ type: 'd1', name: 'DB', database_id: db }, { type: 'secret_text', name: 'COUNT_SECRET', text: cfg.COUNT_SECRET }];
  form.append('metadata', new Blob([JSON.stringify({ main_module: 'worker.mjs', compatibility_date: '2026-11-01', bindings })], { type: 'application/json' }));
  form.append('worker.mjs', new Blob([readFileSync('count/worker.mjs')], { type: 'application/javascript+module' }), 'worker.mjs');
  await api('PUT', `/accounts/${A}/workers/scripts/sparat-count`, form);
  await api('POST', `/accounts/${A}/workers/scripts/sparat-count/subdomain`, { enabled: false, previews_enabled: false });
  const domains = (await api('GET', `/accounts/${A}/workers/domains?hostname=${COUNT_HOST}`)).result ?? [];
  if (!domains.some(d => d.hostname === COUNT_HOST && d.service === 'sparat-count')) {
    try {
      await api('PUT', `/accounts/${A}/workers/domains`, { hostname: COUNT_HOST, service: 'sparat-count', zone_id: Z, environment: 'production' });
      say(`the count Worker: ${COUNT_HOST} asked`);
    } catch (e) {
      say(`the custom domain was refused (${e.message}): a route on a proxied AAAA record instead`);
      const recs = (await api('GET', `/zones/${Z}/dns_records?name=${COUNT_HOST}`)).result ?? [];
      if (!recs.length) await api('POST', `/zones/${Z}/dns_records`, { type: 'AAAA', name: COUNT_HOST, content: '100::', proxied: true, comment: 'Spårat: the count Worker (route)' });
      const routes = (await api('GET', `/zones/${Z}/workers/routes`)).result ?? [];
      if (!routes.some(r => r.pattern === `${COUNT_HOST}/*`)) await api('POST', `/zones/${Z}/workers/routes`, { pattern: `${COUNT_HOST}/*`, script: 'sparat-count' });
    }
  }
  say(`the count Worker is up: https://${COUNT_HOST}/i`);
}

// ---------- apply ----------
async function putWww() {
  const recs = (await api('GET', `/zones/${Z}/dns_records?name=${WWW_HOST}`)).result ?? [];
  if (!recs.length) await api('POST', `/zones/${Z}/dns_records`, { type: 'AAAA', name: WWW_HOST, content: '100::', proxied: true, comment: 'Spårat: www forwards to spårat.app (redirect rule)' });
  else if (!recs.every(r => r.proxied)) throw new Error(`${WWW_HOST} has an address that is not proxied: look in the dashboard`);
  await putRules('http_request_dynamic_redirect', [wwwRule]);
  say('www.spårat.app → spårat.app: forwarding (301, path and query kept)');
}

async function apply() {
  // The S3 keys of the setup token.
  const id = (await api('GET', '/user/tokens/verify')).result.id;
  const keys = { R2_ACCOUNT_ID: A, R2_ACCESS_KEY_ID: id, R2_SECRET_ACCESS_KEY: createHash('sha256').update(cfg.CF_API_TOKEN).digest('hex') };
  if (Object.entries(keys).some(([k, v]) => cfg[k] !== v)) { setLines(keys); say(`wrote R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY into ${envPath}`); }

  // 1. the guard
  const db = await d1(true);
  await sql(db, GUARD_TABLE);
  for (const c of GUARD_ADDED) await sql(db, `ALTER TABLE guard ADD COLUMN ${c}`).catch((e) => { if (!/duplicate column/i.test(e.message)) throw e; });
  await sql(db, `INSERT OR IGNORE INTO guard (id, state, writes_high, why, at, test) VALUES (1, 'open', 0, '', 0, 0)`);
  await putGuard(db);
  // 1b. the viewer count (step 6): its tables, its reading key, the Worker at count.spårat.app
  await putCount(db);

  // 2. rules (each phase's set replaced whole; the guard's block keeps its state; the pause rules theirs)
  const guardOn = (await rulesOf('http_request_firewall_custom')).find(r => r.ref === 'sparat-guard')?.enabled === true;
  await putRules('http_request_firewall_custom', wafRules(guardOn)); say(`custom rules: 4 (the guard's block ${guardOn ? 'ON' : 'off'})`);
  await putRules('http_ratelimit', [rateRule]); say('speed limit: 300 requests / 10 s / address');
  try { await putRules('http_request_cache_settings', [cacheRule(true), tilesCacheRule, pausedCacheRule]); say('cache rules: own Cache-Control decides, 4xx never kept; a missing map tile kept a day; the paused page a minute'); }
  catch (e) { await putRules('http_request_cache_settings', [cacheRule(false)]); say(`cache rule without the 4xx part (refused: ${e.message})`); }
  await putUrlRules(pausedIn(await rulesOf('http_request_transform')));
  try { await putRules('http_response_headers_transform', headerRules(true)); say('header rules: safety/CORS on every answer, noindex on the test pages, tiles and data, no-store on a 4xx'); }
  catch (e) { await putRules('http_response_headers_transform', headerRules(false)); say(`header rules without the 4xx one (refused: ${e.message})`); }
  await putWww();
  await api('PATCH', `/zones/${Z}/settings/always_use_https`, { value: 'on' }); say('Always Use HTTPS: on');
  await api('PATCH', `/zones/${Z}/cache/tiered_cache_smart_topology_enable`, { value: 'on' }); say('Smart Tiered Cache: on');
  const tiered = (await api('GET', `/zones/${Z}/argo/tiered_caching`)).result;
  if (tiered.value !== 'on') {
    if (tiered.editable) { await api('PATCH', `/zones/${Z}/argo/tiered_caching`, { value: 'on' }); say('Tiered Cache: on'); }
    else say('Tiered Cache: off and not switchable with this key: MAX: Caching → Tiered Cache → on, in the dashboard');
  }

  // 3. buckets, then their addresses
  const have = new Set(((await api('GET', `/accounts/${A}/r2/buckets`)).result.buckets ?? []).map(b => b.name));
  for (const b of [SITE_BUCKET, DATA_BUCKET]) if (!have.has(b)) { await api('POST', `/accounts/${A}/r2/buckets`, { name: b, locationHint: 'weur' }); say(`made the bucket ${b}`); }
  for (const [b, domain] of [[SITE_BUCKET, PAGE_HOST], [DATA_BUCKET, DATA_HOST]]) {
    const list = (await api('GET', `/accounts/${A}/r2/buckets/${b}/domains/custom`)).result?.domains ?? [];
    if (!list.some(d => d.domain === domain)) { await api('POST', `/accounts/${A}/r2/buckets/${b}/domains/custom`, { domain, zoneId: Z, enabled: true, minTLS: '1.2' }); say(`${domain} → ${b}: asked`); }
  }
  for (let i = 0; i < 30; i++) {
    const st = await domainState();
    if (st.every(d => d.ownership === 'active' && d.ssl === 'active')) { say('addresses ready:', st.map(d => d.domain).join(', ')); return; }
    if (i === 0 || i % 5 === 4) say('waiting for the addresses:', st.map(d => `${d.domain} ownership ${d.ownership}, certificate ${d.ssl}`).join('; '));
    await new Promise(r => setTimeout(r, 10000));
  }
  say('the addresses are not ready after 5 minutes: run `state` later');
}
async function domainState() {
  const out = [];
  for (const b of [SITE_BUCKET, DATA_BUCKET]) for (const d of (await api('GET', `/accounts/${A}/r2/buckets/${b}/domains/custom`)).result?.domains ?? [])
    out.push({ bucket: b, domain: d.domain, enabled: d.enabled, ownership: d.status?.ownership, ssl: d.status?.ssl });
  return out;
}

// ---------- state, pause, guard ----------
async function guardRow() { const db = await d1(false); return db ? (await sql(db, 'SELECT * FROM guard WHERE id = 1'))[0] : null; }
async function state() {
  const rules = await rulesOf('http_request_transform');
  console.log(`paused: ${pausedIn(rules).join(', ') || 'nothing'}`);
  const g = await guardRow(), doors = (await rulesOf('http_request_firewall_custom')).find(r => r.ref === 'sparat-guard');
  const page = guardPageOn(rules), month = new Date().toISOString().slice(0, 7), extra = g ? extraFor(g.allow, month) : 0;
  console.log(g ? `guard: ${g.state}${g.why ? ` (${g.why})` : ''}${g.writes_high ? ', WRITES HIGH (hour)' : ''}${g.writes_month ? ', WRITES PAST THE MONTH\'S LIMIT' : ''}${g.writes_why ? ` (${g.writes_why})` : ''}`
    + `; last run ${g.at ? new Date(g.at).toISOString() : 'never'}, counts last read ${g.ok_at ? new Date(g.ok_at).toISOString() : 'never'}${g.error ? `; error: ${g.error}` : ''}`
    + `; block rule ${doors?.enabled ? 'ON' : 'off'}, paused page ${page ? 'ON' : 'off'}${extra ? `; this month ${extra} reads more (guard open --month)` : ''}`
    + (g.last ? `\n  counts ${g.last}` : '') : 'guard: not set up');
  for (const d of await domainState()) console.log(`${d.domain} → ${d.bucket}: ${d.enabled ? 'enabled' : 'DISABLED'}, ownership ${d.ownership}, certificate ${d.ssl}`);
}
async function setPause(part, on) {
  if (!PARTS.includes(part)) { console.log(USAGE); process.exit(2); }
  const now = pausedIn(await rulesOf('http_request_transform'));
  const next = on ? [...new Set([...now, part])] : now.filter(p => p !== part);
  await putUrlRules(PARTS.filter(p => next.includes(p)));
  console.log(`paused: ${next.join(', ') || 'nothing'}`);
}
async function guard(what) {
  const db = await d1(false);
  if (!db) { say('the guard is not set up: run apply'); process.exit(1); }
  if (what === 'test') { await sql(db, 'UPDATE guard SET test = 1 WHERE id = 1'); say('the guard shuts the doors at its next run (within 5 minutes)'); return; }
  if (what !== 'open') { console.log(USAGE); process.exit(2); }
  // (since 2026-12-08, the review of the move: opening lifts only that shutting; the month's read limit keeps counting.
  // Shut for the month's reads, opening alone would shut again within 5 minutes: --month gives the month MONTH_EXTRA
  // reads more, each time it is given)
  const row = (await sql(db, 'SELECT * FROM guard WHERE id = 1'))[0] ?? {};
  const month = new Date().toISOString().slice(0, 7), extra = extraFor(row.allow, month);
  const forMonth = /reads this month/.test(row.why ?? '') && !/^test: /.test(row.why ?? '');
  if (forMonth && !args.includes('--month')) {
    say(`the doors were shut for this month's reads (${row.why}): opened, they would shut again within 5 minutes.`);
    say(`to open them for ${MONTH_EXTRA / 1e6} million reads more this month (R2: 0.36 USD a million past the free 10 million): guard open --month`);
    process.exit(1);
  }
  const allow = args.includes('--month') ? `${month}+${extra + MONTH_EXTRA}` : row.allow ?? null;
  // (the row first: a guard run in between then finds it open and leaves the doors to this; the other way round it
  // found them open while its row said shut, and shut them again)
  await sql(db, `UPDATE guard SET state = 'open', why = '', allow = ?1 WHERE id = 1`, [allow ?? '']);
  const was = (await rulesOf('http_request_firewall_custom')).find(r => r.ref === 'sparat-guard')?.enabled;
  await putRules('http_request_firewall_custom', wafRules(false));
  const urls = await rulesOf('http_request_transform');
  if (guardPageOn(urls)) await putRules('http_request_transform', urls.map(r => ({ id: r.id, ref: r.ref, description: r.description, expression: r.expression,
    action: r.action, ...(r.action_parameters ? { action_parameters: r.action_parameters } : {}), enabled: r.ref === 'sparat-guard-page' ? false : r.enabled })));
  say(`doors open${was ? ' (they were shut)' : ''}; the hour's and the month's read limits still shut them${args.includes('--month') ? ` (this month: ${extra + MONTH_EXTRA} reads more than the limit)` : ''}`);
}

// ---------- check (step 2's test) ----------
async function check() {
  const page = createR2(cfg, SITE_BUCKET), data = createR2(cfg, DATA_BUCKET);
  // Only before the site is up (2026-12-08, the review of the move: run now, it would put its test pages over the live
  // index.html, dev/index.html and paused.html and delete them afterwards, and undo a pause of dev): refused while any
  // of them is in the bucket or anything is paused; nothing is written then. After the move use probe (reads only).
  const live = [];
  for (const k of ['index.html', 'dev/index.html', 'dev-light/index.html', 'paused.html']) if ((await page.head(k)).status === 200) live.push(k);
  const pausedNow = pausedIn(await rulesOf('http_request_transform'));
  if (live.length || pausedNow.length) {
    say(`check refused: the site is up (${[...live, ...pausedNow.map(p => `${p} paused`)].join(', ')}); it would overwrite and delete those. Nothing was written. Use: node tools/cloudflare.mjs probe`);
    process.exitCode = 2; return;
  }
  const tag = randomBytes(4).toString('hex');
  const fails = [];
  const ok = (cond, what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) fails.push(what); };
  const get = (url, init) => fetch(url, { redirect: 'manual', ...init, headers: { 'Accept-Encoding': 'gzip', ...(init?.headers ?? {}) } });
  const json = { check: tag, at: new Date().toISOString() };
  const names = { file: `check-${tag}.json`, missing: `check-${tag}-missing.json`, late: `check-${tag}-late.json`, blocked: `check-${tag}-blocked.json` };
  const pageFiles = { 'index.html': `<!doctype html><title>check ${tag} root</title>`, 'dev/index.html': `<!doctype html><title>check ${tag} dev</title>`,
    'paused.html': `<!doctype html><title>check ${tag} paused</title>` };
  const before = await r2Counts();
  try {
    await data.put(names.file, gzipSync(JSON.stringify(json)), { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'Cache-Control': 'public, max-age=300' });
    for (const [k, v] of Object.entries(pageFiles)) await page.put(k, Buffer.from(v), { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    ok(true, 'test files put into both buckets with the S3 keys');

    // the data file, by both spellings
    for (const host of [DATA_HOST, 'data.spårat.app']) {
      const r = await get(`https://${host}/${names.file}`);
      const body = await r.text();
      ok(r.status === 200 && body.includes(tag), `${host}: the test file answers 200 with its contents`);
      ok(r.headers.get('content-encoding') === 'gzip', `${host}: Content-Encoding gzip (got ${r.headers.get('content-encoding')})`);
      ok(r.headers.get('cache-control') === 'public, max-age=300', `${host}: its own Cache-Control (got ${r.headers.get('cache-control')})`);
      for (const [h, v] of Object.entries({ ...SAFE_HEADERS, 'X-Robots-Tag': NOINDEX })) ok(r.headers.get(h) === v, `${host}: ${h}: ${v}`);
      ok(Boolean(r.headers.get('date')), `${host}: Date`);
    }
    let r = await get(`https://${DATA_HOST}/${names.file}`);
    ok(r.headers.get('cf-cache-status') === 'HIT', `a second read is answered from the cache (cf-cache-status ${r.headers.get('cf-cache-status')})`);
    for (let i = 0; i < 50; i++) await (await get(`https://${DATA_HOST}/${names.file}`)).arrayBuffer();

    // missing names: 404, never kept
    for (let i = 0; i < 3; i++) {
      r = await get(`https://${DATA_HOST}/${names.late}`);
      ok(r.status === 404 && r.headers.get('cf-cache-status') !== 'HIT', `a missing name: 404, not from the cache (try ${i + 1}: ${r.status}, ${r.headers.get('cf-cache-status')}, Cache-Control ${r.headers.get('cache-control')})`);
    }
    await data.put(names.late, gzipSync('{"late":true}'), { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'Cache-Control': 'public, max-age=300' });
    r = await get(`https://${DATA_HOST}/${names.late}`);
    ok(r.status === 200, `the same name, put now, answers at once (${r.status})`);
    for (let i = 0; i < 20; i++) await (await get(`https://${DATA_HOST}/${names.missing}`)).arrayBuffer();

    // the page's index rules
    r = await get(`https://${PAGE_HOST}/`); ok((await r.text()).includes(`${tag} root`), '/ shows index.html');
    r = await get(`https://${PAGE_HOST}/dev`); ok((await r.text()).includes(`${tag} dev`), '/dev shows dev/index.html');
    r = await get(`https://${PAGE_HOST}/dev/`); ok((await r.text()).includes(`${tag} dev`), '/dev/ shows dev/index.html');
    r = await get(`http://${PAGE_HOST}/`); ok([301, 308].includes(r.status) && r.headers.get('location')?.startsWith('https://'), `http → https (${r.status})`);

    // pause dev
    await setPause('dev', true); await new Promise(res => setTimeout(res, 15000));
    r = await get(`https://${PAGE_HOST}/dev/x`); ok((await r.text()).includes(`${tag} paused`), 'dev paused: /dev/x shows paused.html');
    r = await get(`https://${PAGE_HOST}/`); ok((await r.text()).includes(`${tag} root`), 'dev paused: / still shows index.html');
    await setPause('dev', false); await new Promise(res => setTimeout(res, 15000));
    r = await get(`https://${PAGE_HOST}/dev/`); ok((await r.text()).includes(`${tag} dev`), 'dev resumed: /dev/ shows dev/index.html again');

    // junk rules
    for (const [what, url, init] of [['a POST to the data address', `https://${DATA_HOST}/${names.file}`, { method: 'POST', body: 'x' }],
      ['?x=1 on a data file', `https://${DATA_HOST}/${names.blocked}?x=1`], ['a data name not ending .json', `https://${DATA_HOST}/x.txt`],
      ['?x on a map tile', `https://${PAGE_HOST}/tiles/x/0/0/0.pbf?x`], ['a PUT to the page', `https://${PAGE_HOST}/index.html`, { method: 'PUT', body: 'x' }]]) {
      r = await get(url, init); ok(r.status === 403, `${what}: blocked (${r.status})`);
    }
    for (let i = 0; i < 20; i++) await (await get(`https://${DATA_HOST}/${names.blocked}?n=${i}`)).arrayBuffer();
  } finally {
    // Cleaned up even after a failure.
    for (const n of Object.values(names)) await data.del(n).catch(() => {});
    for (const k of Object.keys(pageFiles)) await page.del(k).catch(() => {});
    const paused = pausedIn(await rulesOf('http_request_transform'));
    if (paused.includes('dev')) await setPause('dev', false);
  }
  // What the reads cost: R2's counts for the test's names, waited for until they stop changing (also how late they are).
  console.log('waiting for R2\'s counts (up to 20 minutes) ...');
  const t0 = Date.now(); let last = null, same = 0, seen = null;
  while (Date.now() - t0 < 20 * 60000 && same < 3) {
    await new Promise(res => setTimeout(res, 60000));
    const now = await r2Counts(tag);
    const key = JSON.stringify(now);
    if (now.total > 0 && seen === null) seen = Math.round((Date.now() - t0) / 60000);
    same = key === last && now.total > 0 ? same + 1 : 0; last = key;
  }
  const c = JSON.parse(last ?? '{}');
  console.log(`R2's counts for the test's names (first seen after about ${seen ?? '?'} min):`);
  for (const [k, v] of Object.entries(c.by ?? {})) console.log(`  ${k}: ${v}`);
  const of = (n, a) => Object.entries(c.by ?? {}).filter(([k]) => k.startsWith(`${n} ${a}`)).reduce((s, [, v]) => s + v, 0);
  console.log(`  -> 52 reads of the cached file cost ${of(names.file, 'GetObject')} R2 reads; 20 missing names cost ${of(names.missing, 'GetObject')}; 20 blocked requests cost ${of(names.blocked, 'GetObject')}`);
  ok(of(names.blocked, 'GetObject') === 0, 'blocked requests never reach R2');
  ok(of(names.file, 'GetObject') <= 5, `cached reads mostly cost nothing at R2 (${of(names.file, 'GetObject')} of 52)`);
  void before;
  console.log(fails.length ? `check: ${fails.length} FAILED` : 'check: all ok');
  console.log('the guard: run `node tools/cloudflare.mjs guard test`, then `state` after 5-20 minutes, then `guard open`');
  process.exitCode = fails.length ? 1 : 0;
}
// ---------- probe (2026-12-08): the address rules, live, reading only ----------
// Each address asked once (no file is written; the count gets no line: its 14-byte message is not a valid one, so the
// Worker answers 400 when the rule lets it through). Ours: anything but 403. Made up: 403 (Cloudflare's block).
async function probe() {
  const P = `https://${PAGE_HOST}`, D = `https://${DATA_HOST}`, C = `https://${COUNT_HOST}`;
  const html = await (await fetch(`${P}/`)).text();
  const asset = /src="\/(assets\/[^"]+\.js)"/.exec(html)?.[1];
  const slot = Math.floor(Date.now() / 5000) - 2;
  const tileDate = /tiles\/(\d{4}-\d\d-\d\d)\//.exec(html)?.[1] ?? '2026-11-09';
  const ours = [['/', P + '/'], ['/?train=1234', P + '/?train=1234'], ['/dev/?train=1234', P + '/dev/?train=1234'], ['/dev/', P + '/dev/'], ['/dev', P + '/dev'], ['/index.html', P + '/index.html'],
    ['rail-net.json?v=…', P + '/rail-net.json?v=x1'], ['sweden-mask.json', P + '/sweden-mask.json'], ['map/light.json', P + '/map/light.json'],
    ...(asset ? [[asset, `${P}/${asset}`]] : []), ['a map tile', `${P}/tiles/${tileDate}/0/0/0.pbf`], ['robots.txt', P + '/robots.txt'], ['paused.html', P + '/paused.html'],
    ['/dev/rail-net.json', P + '/dev/rail-net.json'], ['data: a live file', `${D}/live-${slot}.json`], ['data: a missing history file', `${D}/history-1.json`],
    ['data: robots.txt', D + '/robots.txt'], ['count: /guard', C + '/guard'], ['count: OPTIONS /i', C + '/i', { method: 'OPTIONS' }],
    ['count: POST /i, 14 bytes (not a valid id: 400)', C + '/i', { method: 'POST', body: 'XXXXXXXXXXXX s' }]];
  const junk = [['/favicon.ico', P + '/favicon.ico'], ['/x.php', P + '/x.php'], ['/random.json', P + '/random.json'], ['/licences.txt?x=1', P + '/licences.txt?x=1'],
    ['rail-net.json?x=1', P + '/rail-net.json?x=1'], ['/assets/x.js?x', P + '/assets/x.js?x'], ['a tile with ?x', `${P}/tiles/${tileDate}/0/0/0.pbf?x`],
    ['/tiles/x.txt', P + '/tiles/x.txt'], ['a PUT to the page', P + '/index.html', { method: 'PUT', body: 'x' }], ['/dev/x.txt', P + '/dev/x.txt'],
    ['data: /x.json', D + '/x.json'], ['data: a live file with ?x', `${D}/live-${slot}.json?x`], ['data: /random-1.json', D + '/random-1.json'],
    ['data: a POST', D + '/live-1.json', { method: 'POST', body: 'x' }], ['data: the marker', D + '/.sparat-data'], ['data: a very long name', `${D}/live-${'1'.repeat(60)}.json`],
    ['count: GET /i', C + '/i'], ['count: POST /i, 15 bytes', C + '/i', { method: 'POST', body: 'XXXXXXXXXXXX s!' }],
    ['count: POST /i, 1000 bytes', C + '/i', { method: 'POST', body: 'x'.repeat(1000) }], ['count: /x', C + '/x'], ['count: POST /lines', C + '/lines', { method: 'POST', body: 'x' }]];
  let bad = 0;
  for (const [want, list] of [['ours', ours], ['made up', junk]]) for (const [what, url, init] of list) {
    let st;
    try { const r = await fetch(url, { redirect: 'manual', ...init }); st = r.status; await r.arrayBuffer().catch(() => {}); } catch (e) { st = `error ${e.message}`; }
    const good = want === 'ours' ? st !== 403 && typeof st === 'number' : st === 403;
    if (!good) bad++;
    console.log(`${good ? 'ok  ' : 'FAIL'} ${want === 'ours' ? 'let through' : 'turned away'}: ${what} (${st})`);
  }
  console.log(bad ? `probe: ${bad} FAILED` : 'probe: all ok');
  process.exitCode = bad ? 1 : 0;
}

// R2's operations of the last hour, per name and action (the test's names only, when tag is given).
async function r2Counts(tag) {
  const now = Date.now();
  const query = `query($a: String!, $s: Time!, $e: Time!) { viewer { accounts(filter: {accountTag: $a}) {
    r2OperationsAdaptiveGroups(limit: 1000, filter: {datetime_geq: $s, datetime_leq: $e}) { sum { requests } dimensions { actionType objectName responseStatusCode } } } } }`;
  const j = await api('POST', '/graphql', { query, variables: { a: A, s: new Date(now - 3600000).toISOString(), e: new Date(now).toISOString() } });
  if (j.errors?.length) throw new Error(`graphql: ${JSON.stringify(j.errors).slice(0, 300)}`);
  const by = {}; let total = 0;
  for (const g of j.data?.viewer?.accounts?.[0]?.r2OperationsAdaptiveGroups ?? []) {
    if (tag && !String(g.dimensions.objectName ?? '').includes(tag)) continue;
    const k = `${g.dimensions.objectName} ${g.dimensions.actionType} ${g.dimensions.responseStatusCode}`;
    by[k] = (by[k] ?? 0) + g.sum.requests; total += g.sum.requests;
  }
  return { by, total };
}

if (mode === 'apply') await apply();
else if (mode === 'www') await putWww();
else if (mode === 'state') await state();
else if (mode === 'pause' || mode === 'resume') await setPause(args[1], mode === 'pause');
else if (mode === 'guard') await guard(args[1]);
else if (mode === 'check') await check();
else if (mode === 'probe') await probe();
