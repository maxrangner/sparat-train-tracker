// Checks the cost guard (guard/worker.mjs) and its public answer (count/worker.mjs GET /guard), with no network: the
// guard's runs against a pretend Cloudflare (its counts, the zone's rules) and Node's own SQLite behind a stand-in for
// D1. Made 2026-12-08 (the review of the move, Max: all picked): the guard could be blind for hours and look healthy,
// "guard open" turned the month's limit off for the rest of the month, a failed run cleared "writes high".
// Run: node tools/guard-check.mjs     exit code 0: all hold; 1: one failed
import { DatabaseSync } from 'node:sqlite';
import { run, judge, extraFor, MONTH_EXTRA, monthPace } from '../guard/worker.mjs';
import { handle } from '../count/worker.mjs';

let bad = 0;
const check = (name, ok, more = '') => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !more ? '' : `\n     ${more}`}`); };
const NOW = Date.parse('2026-12-08T12:00:00Z'), MONTH = '2026-12';
const LIMITS = { READS_HOUR: '300000', READS_MONTH: '8000000', WRITES_HOUR: '10000', WRITES_MONTH: '1000000' };

// The guard's table as tools/cloudflare.mjs makes it (and D1's calls as the Workers use them).
function d1({ row = {}, failRead = false } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE guard (id INTEGER PRIMARY KEY CHECK (id = 1), state TEXT, writes_high INTEGER, why TEXT, at INTEGER, last TEXT,
    error TEXT, test INTEGER, allow TEXT, ok_at INTEGER, writes_month INTEGER, writes_why TEXT)`);
  const r = { state: 'open', writes_high: 0, why: '', at: 0, test: 0, allow: null, ok_at: null, writes_month: 0, writes_why: '', ...row };
  db.prepare('INSERT INTO guard (id, state, writes_high, why, at, test, allow, ok_at, writes_month, writes_why) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(r.state, r.writes_high, r.why, r.at, r.test, r.allow, r.ok_at, r.writes_month, r.writes_why);
  const DB = { prepare(sql) {
    let args = [];
    const st = db.prepare(sql);
    const o = { bind(...a) { args = a; return o; },
      first: async () => { if (failRead) throw new Error('D1 is not answering'); return st.get(...args) ?? null; },
      run: async () => { if (failRead) throw new Error('D1 is not answering'); st.run(...args); return { success: true }; },
      all: async () => ({ results: st.all(...args) }) };
    return o;
  } };
  return { db, DB, row: () => db.prepare('SELECT * FROM guard WHERE id = 1').get() };
}

// A pretend Cloudflare: R2's counts for the hour and the month, and the zone's two rule phases. fail: 'hour' | 'month'
// | 'both' (its counts refused); pageRefused: the URL rules can't be changed (the guard's key without that right).
function cloudflare({ hour = { reads: 1000, writes: 1500 }, month = { reads: 200000, writes: 234000 }, fail = null, pageRefused = false,
  blockOn = false, pageOn = false } = {}) {
  const rules = {
    http_request_firewall_custom: [{ id: 'a', ref: 'sparat-guard', expression: 'x', action: 'block', enabled: blockOn },
      { id: 'b', ref: 'sparat-data-junk', expression: 'y', action: 'block', enabled: true }],
    http_request_transform: [{ id: 'c', ref: 'sparat-index', expression: 'z', action: 'rewrite', enabled: true },
      { id: 'd', ref: 'sparat-guard-page', expression: 'w', action: 'rewrite', enabled: pageOn }],
  };
  const puts = [];
  const groups = c => [{ sum: { requests: c.reads }, dimensions: { actionType: 'GetObject' } }, { sum: { requests: c.writes }, dimensions: { actionType: 'PutObject' } }];
  const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
  globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(url), body = opts.body ? JSON.parse(opts.body) : null;
    if (u.pathname.endsWith('/graphql')) {
      const isHour = Date.parse(body.variables.f) > NOW - 2 * 3600000;
      if (fail === 'both' || fail === (isHour ? 'hour' : 'month')) return json(200, { errors: [{ message: 'not allowed' }] });
      return json(200, { data: { viewer: { accounts: [{ r2OperationsAdaptiveGroups: groups(isHour ? hour : month) }] } } });
    }
    const phase = /phases\/([a-z_]+)\/entrypoint/.exec(u.pathname)?.[1];
    if (!phase) return json(404, { success: false });
    if (opts.method === 'PUT') {
      if (pageRefused && phase === 'http_request_transform') return json(403, { success: false, errors: [{ message: 'not entitled' }] });
      rules[phase] = body.rules; puts.push(phase); return json(200, { success: true });
    }
    return json(200, { success: true, result: { rules: rules[phase] } });
  };
  return { rules, puts, on: phase => rules[phase].find(r => r.ref.startsWith('sparat-guard')).enabled };
}
const envOf = DB => ({ DB, CF_GUARD_TOKEN: 't', ACCOUNT_ID: '0'.repeat(32), ZONE_ID: '1'.repeat(32), ...LIMITS });
const guardAnswer = async DB => (await handle(new Request('https://count.x/guard'), { DB, COUNT_SECRET: 'x' })).json();
const B = 'http_request_firewall_custom', P = 'http_request_transform';

// 1. A normal run: open, the counts' time kept, no error, no rule touched.
{
  const g = d1(), cf = cloudflare();
  await run(envOf(g.DB), NOW);
  const r = g.row(), a = await guardAnswer(g.DB);
  check('a normal run: open, counts read now, no error, no rule touched', r.state === 'open' && r.ok_at === NOW && r.error === null && !cf.puts.length);
  check('  /guard says so: okAt, no error, writes not high', a.state === 'open' && a.okAt === NOW && a.error === null && a.writesHigh === false && a.writesMonth === false, JSON.stringify(a));
}
// 2. The counts refused: the error is kept and told (its kind only), the last good time stays, "writes high" stays.
{
  const g = d1({ row: { writes_high: 1, writes_why: '12000 writes in the last hour (limit 10000)', ok_at: NOW - 3600000 } });
  cloudflare({ fail: 'both' });
  await run(envOf(g.DB), NOW);
  const r = g.row(), a = await guardAnswer(g.DB);
  check(`the counts refused: the error kept, okAt not moved, writes high kept (${r.error})`, /^counts: /.test(r.error) && r.ok_at === NOW - 3600000 && r.writes_high === 1 && r.at === NOW);
  check(`  /guard tells it: error "${a.error}", okAt an hour old, writesHigh still true; no error text`, a.error === 'counts' && a.okAt === NOW - 3600000 && a.writesHigh === true && !/graphql|allowed/.test(JSON.stringify(a)), JSON.stringify(a));
}
// 3. The month refused, the hour read: the hour is still judged (over: shut), okAt not moved.
{
  const g = d1(), cf = cloudflare({ fail: 'month', hour: { reads: 400000, writes: 100 } });
  await run(envOf(g.DB), NOW);
  const r = g.row();
  check('the month refused, the hour over: the doors shut all the same', r.state === 'shut' && cf.on(B) && cf.on(P) && /reads in the last hour/.test(r.why) && r.ok_at === null);
}
// 4. Over the hour: both rules on, the reason kept; the next runs keep them on and put nothing more.
{
  const g = d1(), cf = cloudflare({ hour: { reads: 300001, writes: 0 } });
  await run(envOf(g.DB), NOW);
  const n = cf.puts.length;
  await run(envOf(g.DB), NOW + 300000);
  check(`over the hour: the block and the paused page on (${cf.puts.join(', ')}); the next run puts nothing more`, g.row().state === 'shut' && cf.on(B) && cf.on(P) && n === 2 && cf.puts.length === 2);
}
// 5. The row says shut, the block found off (a click, an apply at the wrong moment): switched on again, though the
// counts are now under the limits.
{
  const g = d1({ row: { state: 'shut', why: '400000 reads in the last hour (limit 300000)' } }), cf = cloudflare({ blockOn: false, pageOn: false });
  await run(envOf(g.DB), NOW);
  check('shut in the row, the rules found off: both on again', g.row().state === 'shut' && cf.on(B) && cf.on(P));
}
// 6. D1 can't be read: the counts are judged and the doors shut all the same.
{
  const g = d1({ failRead: true }), cf = cloudflare({ hour: { reads: 500000, writes: 0 } });
  const out = await run(envOf(g.DB), NOW);
  check(`D1 not answering: the doors shut all the same (${out.error})`, cf.on(B) && cf.on(P) && /^state: /.test(out.error));
}
// 7. The paused page can't be switched (the guard's key without the URL rules' right): the block is on, the state shut,
// the error told as "page".
{
  const g = d1(), cf = cloudflare({ hour: { reads: 500000, writes: 0 }, pageRefused: true });
  await run(envOf(g.DB), NOW);
  const a = await guardAnswer(g.DB);
  check(`the paused page refused: the block on all the same, shut, the error told ("${a.error}")`, cf.on(B) && !cf.on(P) && g.row().state === 'shut' && a.error === 'page');
}
// 8. The month: an old "open" (allow "YYYY-MM", before 2026-12-08: the limit off for the month) no longer lifts it;
// "guard open --month" (allow "YYYY-MM+extra") lifts it by that many.
{
  const month = { reads: 8500000, writes: 0 }, L = { readsHour: 300000, readsMonth: 8000000, writesHour: 10000, writesMonth: 1000000 };
  const old = judge({ hour: { reads: 0, writes: 0 }, month }, L, { allow: MONTH }, MONTH);
  const more = judge({ hour: { reads: 0, writes: 0 }, month }, L, { allow: `${MONTH}+${MONTH_EXTRA}` }, MONTH);
  const lastMonth = judge({ hour: { reads: 0, writes: 0 }, month }, L, { allow: `2026-11+${MONTH_EXTRA}` }, MONTH);
  check('the month: an old "open" no longer lifts its limit; --month gives 2 million more; last month\'s extra not this month\'s',
    old.shut && !more.shut && lastMonth.shut && extraFor(`${MONTH}+${MONTH_EXTRA}`, MONTH) === MONTH_EXTRA && extraFor('junk', MONTH) === 0);
}
// 9. Writes: the month heading past R2's free million at its pace marks writesMonth, not the hour's writesHigh
// (2026-12-08 12:00 is 7.5 days into a 31-day month: 260,000 so far is ~1.07 million by its end).
{
  const g = d1(); cloudflare({ hour: { reads: 0, writes: 1500 }, month: { reads: 0, writes: 260000 } });
  await run(envOf(g.DB), NOW);
  const a = await guardAnswer(g.DB);
  check(`writes this month on pace past the free million: writesMonth, not writesHigh; open (${a.writesWhy})`, a.writesMonth === true && a.writesHigh === false && a.state === 'open' && /on pace for 1074667/.test(a.writesWhy));
}
// 9b. The pace (2026-12-09): a normal month (~31,200 writes a day, ~0.97 million) is never marked, on any day; nor
// in the first 7 days, however fast; past the free million it is, on any day; once marked it stays until 2 % under.
{
  const L = { readsHour: 300000, readsMonth: 8000000, writesHour: 10000, writesMonth: 1000000 }, H = { reads: 0, writes: 1300 };
  const at = (d, h = 0) => Date.parse(`2027-01-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00Z`);
  const days = t => (t - at(1)) / 86400000;
  const on = (writes, t, row = {}) => judge({ hour: H, month: { reads: 0, writes } }, L, row, '2027-01', t).writesMonth;
  let normal = 0;
  for (let d = 1; d <= 31; d++) for (const h of [0, 7, 12, 23]) if (on(Math.round(31200 * days(at(d, h))), at(d, h))) normal++;
  check('a normal month (31,200 writes a day) is never marked, any day of the month', normal === 0, `marked ${normal} times`);
  check('before 7 days of the month have passed, not judged on pace (just under 7 days at 3 times normal: not marked)', on(7 * 93600, at(8, 0) - 1) === false);
  check('after 7 days, on pace (7 days at 1.1 times normal: marked)', on(Math.round(7 * 34320), at(8, 0)) === true);
  check('past the free million: marked on any day (a map upload of 1.2 million on the 2nd)', on(1200000, at(2, 12)) === true);
  const near = Math.round(0.99 * 1000000 * days(at(15)) / 31);
  check('marked, it stays while the pace is under 2 % below; clears under it',
    on(near, at(15), { writes_month: 1 }) === true && on(near, at(15)) === false && on(Math.round(near * 0.985), at(15), { writes_month: 1 }) === false);
  check('the pace: half the month, half the writes = the whole', Math.round(monthPace(500000, Date.parse('2027-01-16T12:00:00Z'))) === 1000000);
  check('without the time, the pace is not judged', judge({ hour: H, month: { reads: 0, writes: 990000 } }, L, {}, '2027-01').writesMonth === false);
}
// 10. Open and under the limits after being shut by the hour, opened by hand: stays open, no rule touched.
{
  const g = d1({ row: { state: 'open', why: '' } }), cf = cloudflare({ blockOn: false });
  await run(envOf(g.DB), NOW);
  check('open, under the limits: no rule touched', !cf.puts.length && g.row().state === 'open');
}
// 11. /guard when D1 fails: 503 (the monitor counts it as not read), not a crash.
{
  const g = d1({ failRead: true });
  const res = await handle(new Request('https://count.x/guard'), { DB: g.DB, COUNT_SECRET: 'x' });
  check(`/guard with D1 not answering: ${res.status}`, res.status === 503);
}

console.log(bad ? `guard-check: ${bad} FAILED` : 'guard-check: all ok');
process.exitCode = bad ? 1 : 0;
