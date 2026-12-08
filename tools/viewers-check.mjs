// Checks the viewer count (Max, 2026-11-23: "how many are using my app and site"): the page's "I'm here" (src/count.js),
// the counter (count/worker.mjs since 2026-12-07, run here on Node's own SQLite behind a stand-in for Cloudflare's D1;
// count/i.php on one.com before) and the fetcher's reading and counting (fetcher/count-reader.mjs, fetcher/viewers.mjs).
// No internet. Run: node tools/viewers-check.mjs
import { startCount, EVERY_MS } from '../src/count.js';
import * as viewersCode from '../fetcher/viewers.mjs';
const { createViewers, addLines, dayCounts, IDS_MAX = 0, LINES_FULL } = viewersCode;
import { createCountReader } from '../fetcher/count-reader.mjs';
import { handle, TABLES, LINES_MAX, LINES_PAGE } from '../count/worker.mjs';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MIN = 60000;
let bad = 0;
const check = (name, ok, more = '') => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !more ? '' : `\n     ${more}`}`); };
const at = s => Date.parse(/[+-]\d\d:\d\d$/.test(s) ? s : `${s}:00+01:00`);   // Swedish winter time

// ---------- the page: src/count.js ----------
function page({ start = '2026-11-23T10:00', hidden = false, off = false, robot = false, url = 'https://x/count/i.php', storage } = {}) {
  let t = at(start);
  const sent = [], listeners = [], timers = [];
  const doc = { hidden, addEventListener: (k, f) => listeners.push(f), removeEventListener() {} };
  const store = storage ?? (() => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; })();
  const stop = startCount({ url, kind: 's', now: () => t, doc, storage: store, send: (u, body) => sent.push({ t, body }),
    off: () => off, robot, every: f => timers.push(f), stopEvery() {} });
  return {
    sent, doc, store, stop,
    // Time passes: the 30-s timer runs.
    pass(ms) { const end = t + ms; while (t < end) { t = Math.min(end, t + 30000); for (const f of timers) f(); } },
    show(v) { doc.hidden = !v; for (const f of listeners) f(); },
    set off(v) { off = v; },
  };
}
{
  const p = page();
  check('the page: "I\'m here" at opening', p.sent.length === 1 && /^[a-z0-9]{12} s$/.test(p.sent[0].body), JSON.stringify(p.sent));
  p.pass(4 * MIN);
  check('the page: nothing more within 5 minutes', p.sent.length === 1);
  p.pass(2 * MIN);
  check('the page: again after 5 minutes, the same id', p.sent.length === 2 && p.sent[1].body === p.sent[0].body && p.sent[1].t - p.sent[0].t >= EVERY_MS);
  p.pass(60 * MIN);
  check(`the page: an hour open sends ${p.sent.length - 2} more (12 expected)`, p.sent.length - 2 === 12);
  p.show(false); const n = p.sent.length; p.pass(30 * MIN);
  check('the page: nothing while hidden', p.sent.length === n);
  p.show(true);
  check('the page: shown again: at once', p.sent.length === n + 1);
}
{
  // The id is new on the Swedish day, not the UTC one: 23:50 and 00:05 Swedish time are two days, 00:30 and 00:50 one.
  const p = page({ start: '2026-11-23T23:50' });
  p.pass(15 * MIN);
  const before = p.sent.filter(x => x.t < at('2026-11-24T00:00')).map(x => x.body), after = p.sent.filter(x => x.t >= at('2026-11-24T00:00')).map(x => x.body);
  check('the page: a new id at Swedish midnight', before.length && after.length && new Set(before).size === 1 && new Set(after).size === 1 && before[0] !== after[0], JSON.stringify(p.sent));
  const q = page({ start: '2026-11-24T00:30' }); q.pass(20 * MIN);
  check('the page: the same id within the day (also kept in storage over a reload)', q.sent.length >= 2 && new Set(q.sent.map(x => x.body)).size === 1
    && page({ start: '2026-11-24T00:52', storage: q.store }).sent[0].body === q.sent[0].body);
}
{
  const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  const p = page({ storage: broken }); p.pass(6 * MIN);
  check('the page: storage blocked: still counted, one id for the page', p.sent.length === 2 && p.sent[0].body === p.sent[1].body);
  check('the page: "Don\'t count me": nothing', page({ off: true }).sent.length === 0);
  const q = page(); q.off = true; q.pass(30 * MIN);
  check('the page: "Don\'t count me" turned on while open: nothing more', q.sent.length === 1);
  check('the page: a test browser (navigator.webdriver): nothing', page({ robot: true }).sent.length === 0);
  check('the page: a build without a count address (dev, tests): nothing', page({ url: '' }).sent.length === 0);
  check('the page: hidden at opening: nothing', page({ hidden: true }).sent.length === 0);
  const env = existsSync(join(ROOT, '.env')) ? readFileSync(join(ROOT, '.env'), 'utf8') : '';
  check('.env has no VITE_COUNT_URL (the dev page and phone builds never count)', !/^\s*VITE_COUNT_URL\s*=\s*\S/m.test(env));
}


// ---------- the counter: count/worker.mjs, on Node's own SQLite behind a D1 stand-in ----------
// D1's calls as the Worker uses them: prepare(sql).bind(...).first() / run() / all() -> { results }. failInsert: an
// insert into lines throws (a write D1 refuses).
function d1({ failInsert = false } = {}) {
  const db = new DatabaseSync(':memory:');
  for (const t of TABLES) db.exec(t);
  db.exec(`CREATE TABLE guard (id INTEGER PRIMARY KEY, state TEXT, writes_high INTEGER, why TEXT, at INTEGER, last TEXT, error TEXT, test INTEGER, allow TEXT)`);
  const DB = { prepare(sql) {
    let args = [];
    const st = db.prepare(sql);
    const o = { bind(...a) { args = a; return o; },
      first: async () => st.get(...args) ?? null,
      run: async () => { if (failInsert && /INSERT INTO lines/.test(sql)) throw new Error('D1 refused'); st.run(...args); return { success: true }; },
      all: async () => ({ results: st.all(...args) }) };
    return o;
  } };
  return { db, env: { DB, COUNT_SECRET: 's3cret-s3cret-s3cret' } };
}
const SECRET = 's3cret-s3cret-s3cret';
// (with its size, as a browser sends it: count/worker.mjs refuses a message without one since 2026-12-08)
const post = (env, body, t = Date.now(), method = 'POST', size = true) => handle(new Request('https://count.x/i', { method,
  ...(method === 'POST' ? { body, headers: size && body !== null ? { 'content-length': String(Buffer.byteLength(body)) } : {} } : {}) }), env, t);
const linesOf = (env, day, from = 0, secret = SECRET) => handle(new Request(`https://count.x/lines?day=${day}&from=${from}`, { headers: secret ? { 'x-count-secret': secret } : {} }), env);
const reader = env => createCountReader({ COUNT_URL: 'https://count.x/i', COUNT_SECRET: SECRET }, { fetch: (u, o) => handle(new Request(u, o), env) });
const sweDay = t => new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' });
{
  const { env } = d1();
  const t = at('2026-11-23T10:00'), day = '2026-11-23';
  const a = await post(env, 'abcdefghij12 s', t), b = await post(env, 'abcdefghij13 a\n', t + 1000);
  const r = await linesOf(env, day), text = await r.text();
  check(`the counter: a good "I'm here" kept (${a.status}, ${b.status}), read back with the key`, a.status === 204 && b.status === 204 && r.status === 200
    && text === `${Math.floor(t / 1000)} abcdefghij12 s\n${Math.floor(t / 1000) + 1} abcdefghij13 a\n`, text);
  check('the counter: its answers say any site may send, never kept, nosniff', a.headers.get('access-control-allow-origin') === '*' && a.headers.get('cache-control') === 'no-store' && a.headers.get('x-content-type-options') === 'nosniff');
  const refused = await Promise.all(['ABCDEFGHIJ12 s', 'abc s', 'abcdefghij12 x', 'abcdefghij12 s extra', 'x'.repeat(5000), '../../etc s', ''].map(x => post(env, x, t).then(r2 => r2.status)));
  const get = (await post(env, null, t, 'GET')).status, opt = (await post(env, null, t, 'OPTIONS')).status;
  check(`the counter: wrong lines refused (${refused.join(' ')}), a plain visit too (${get}), OPTIONS ${opt}; nothing kept`,
    refused.every(s => s === 400) && get === 405 && opt === 204 && (await (await linesOf(env, day)).text()).split('\n').length === 3);
  const none = (await linesOf(env, day, 0, null)).status, wrong = (await linesOf(env, day, 0, 's3cret-s3cret-s3creX')).status, short = (await linesOf(env, day, 0, 's3cret')).status;
  check('the counter: a message without its size refused (400), nothing kept', (await post(env, 'abcdefghij14 s', t, 'POST', false)).status === 400
    && (await (await linesOf(env, day)).text()).split('\n').length === 3);
  check(`the counter: the lines only with the key (none ${none}, a wrong one ${wrong}, a part of it ${short})`, none === 403 && wrong === 403 && short === 403);
  check('the counter: a day with no lines reads empty; a malformed day refused', (await (await linesOf(env, '2026-11-20')).text()) === '' && (await linesOf(env, '../x')).status === 400);
  const g = await handle(new Request('https://count.x/guard'), env);
  check('the counter: /guard answers without a key (the guard not set up here: unknown)', g.status === 200 && (await g.json()).state === 'unknown');
}
{
  // The 8-day drop: lines of 10 days ago and of 3 days ago; the day's first line drops the old ones only.
  const { env, db } = d1();
  const now = at('2026-11-23T09:00');
  await post(env, 'aaaaaaaaaaa1 s', now - 10 * 86400000);
  await post(env, 'bbbbbbbbbbb2 s', now - 3 * 86400000);
  await post(env, 'ccccccccccc3 s', now);
  const days = db.prepare('SELECT day FROM days ORDER BY day').all().map(r => r.day), lines = db.prepare('SELECT day FROM lines').all().map(r => r.day);
  check('the counter: lines and days older than 8 days dropped at a day\'s first line, newer kept', JSON.stringify(days) === JSON.stringify(['2026-11-20', '2026-11-23']) && lines.length === 2, JSON.stringify({ days, lines }));
}
{
  // The day's cap (45,000 lines): one more is kept at 44,999, then 507; the next day starts again.
  const { env, db } = d1();
  const t = at('2026-11-23T10:00'), day = '2026-11-23';
  await post(env, 'abcdefghij12 s', t);
  const ins = db.prepare('INSERT INTO lines (day, line) VALUES (?1, ?2)');
  db.exec('BEGIN'); for (let i = 1; i < LINES_MAX - 1; i++) ins.run(day, `${Math.floor(t / 1000)} ${i.toString(36).padStart(12, '0')} s`); db.exec('COMMIT');
  const last = await post(env, 'abcdefghij12 s', t), over = await post(env, 'abcdefghij12 s', t);
  const next = await post(env, 'abcdefghij12 s', at('2026-11-24T00:10'));
  check(`the counter: a day takes ${LINES_MAX} lines (the last ${last.status}), then no more (${over.status}); the next day again (${next.status})`, last.status === 204 && over.status === 507 && next.status === 204);
  // Read across pages through the fetcher's reader: 45,000 lines, three pages, none of the next day's.
  let from = 0, pages = 0, got = 0, more = true;
  const rd = reader(env);
  while (more) { const r = await rd.read(day, from); from += r.lines; got += r.lines; pages++; more = r.more; }
  check(`the counter: the day read in pages of ${LINES_PAGE}: ${got} lines in ${pages} pages, none of the next day's`, got === LINES_MAX && pages === Math.ceil(LINES_MAX / LINES_PAGE));
  const v = createViewers({ read: (d, f) => rd.read(d, f), now: () => at('2026-11-24T00:30') });
  await v.round();
  const c = v.status().days.find(x => x.day === day);
  check(`the fetcher: a full day (${LINES_MAX} lines) counted "at least"; the next day not`, c?.atLeast === true && !('atLeast' in (v.status().days.find(x => x.day === '2026-11-24') ?? {})), JSON.stringify(v.status().days));
  const { env: bad } = d1({ failInsert: true });
  check('the counter: a line that can\'t be kept answers 500, not 204', (await post(bad, 'abcdefghij12 s', t)).status === 500);
}

// ---------- the fetcher: fetcher/viewers.mjs, reading the counter above ----------
// A made-up day: 3 site viewers and 1 app viewer; each sends every 5 minutes while open.
function madeDay(day) {
  const t0 = at(`${day}T08:00`), out = [];
  for (let i = 0; i < 24; i++) out.push([t0 + i * 5 * MIN, 'aaaaaaaaaaa1 s']);           // 08:00-09:55
  for (let i = 0; i < 6; i++) out.push([t0 + 30 * MIN + i * 5 * MIN, 'bbbbbbbbbbb2 s']);  // 08:30-08:55
  for (let i = 0; i < 3; i++) out.push([t0 + 40 * MIN + i * 5 * MIN, 'ccccccccccc3 a']);  // 08:40-08:50
  out.push([at(`${day}T18:00`), 'ddddddddddd4 s'], [at(`${day}T18:00`), 'junk line']);
  return out.sort((a, b) => a[0] - b[0]);
}
{
  const { env } = d1();
  for (const [t, body] of [...madeDay('2026-11-22'), ...madeDay('2026-11-10')].sort((a, b) => a[0] - b[0])) await post(env, body, t);
  const today = madeDay('2026-11-23');
  let t = at('2026-11-23T07:00');
  const rd = reader(env);
  const v = createViewers({ read: (d, f) => rd.read(d, f), now: () => t });
  await v.round();
  // Today's lines arrive between the rounds, in pieces.
  for (const n of [5, 7, 8, 100]) {
    for (const [tt, body] of today.splice(0, n)) await post(env, body, tt);
    t += 10 * MIN; await v.round();
  }
  t = at('2026-11-23T20:00'); await v.round();
  const s = v.status(), d23 = s.days.find(x => x.day === '2026-11-23'), d22 = s.days.find(x => x.day === '2026-11-22');
  check(`the fetcher: a day counted: ${d23?.people} people (app ${d23?.app}, site ${d23?.site}), most at once ${d23?.peak}; the day before too`,
    d23?.people === 4 && d23.app === 1 && d23.site === 3 && d23.peak === 3 && d22?.people === 4, JSON.stringify(s.days));
  check('the fetcher: a day older than 8 days is left out', !s.days.some(x => x.day === '2026-11-10'));
  const h8 = s.hours.find(h => h.t === at('2026-11-23T08:00'));
  check(`the fetcher: the hours: 08-09 ${h8?.people} people, most at once ${h8?.peak}`, h8?.people === 3 && h8.peak === 3, JSON.stringify(s.hours));
  const w = createViewers({ read: (d, f) => rd.read(d, f), now: () => t });
  await w.round();
  check('the fetcher: after a restart the same counts', JSON.stringify(w.status().days) === JSON.stringify(s.days));
  const x = createViewers({ read: () => Promise.reject(new Error('the count answered 503')), now: () => t });
  await x.round();
  check('the fetcher: the count not reachable: an error in the status, no crash', x.status().error === 'the count answered 503' && x.status().days.length === 0);
  let threw = '';
  try { createCountReader({ COUNT_URL: 'https://count.x/i', COUNT_SECRET: '' }); } catch (e) { threw = e.message; }
  check('the fetcher: COUNT_URL without COUNT_SECRET stops at the start, said plainly', /COUNT_SECRET/.test(threw));
}
{
  // A flood of made-up ids (2026-12-05, v1 review r7-6): the day keeps IDS_MAX of them and no more; the count then says
  // "at least". An id already known is still counted after that.
  const line = (t, id, k) => `${Math.floor(t / 1000)} ${id} ${k}\n`;
  const d = { day: '2026-11-23', offset: 0, rest: '', ids: new Map(), hours: new Map(), slots: new Map() };
  const t0 = at('2026-11-23T00:30'), id = i => i.toString(36).padStart(12, '0');
  let s = '';
  for (let i = 0; i < 77000; i++) s += line(t0 + i * 1000, id(i), 's');
  addLines(d, s);
  addLines(d, line(at('2026-11-23T23:00'), id(5), 'a') + line(at('2026-11-23T23:00'), 'zzzzzzzzzzzz', 'a'));
  const c = dayCounts(d);
  let kept = d.ids.size;
  for (const set of d.slots.values()) kept += set.size;
  for (const h of d.hours.values()) { kept += h.ids.size; for (const set of h.slots.values()) kept += set.size; }
  check(`the fetcher: 77,000 made-up ids in a day: ${c.people} kept (IDS_MAX ${IDS_MAX}), the count says "at least", a known id still counted (app ${c.app})`,
    IDS_MAX > 0 && IDS_MAX < 77000 && c.people === IDS_MAX && c.atLeast === true && c.app === 1 && kept <= 4 * IDS_MAX + 4, `${JSON.stringify(c)}, ${kept} entries kept`);
  check('the fetcher: the day\'s full mark is the counter\'s cap', LINES_FULL === LINES_MAX);
}
void sweDay;

console.log(bad ? `viewers check FAILED (${bad})` : 'viewers check ok');
process.exit(bad ? 1 : 0);
