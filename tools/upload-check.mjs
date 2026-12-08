// Checks the fetcher's uploader (fetcher/upload.mjs): only Spårat's own files, only in its bucket, the order after a
// break, the retries, the states (refused bucket or keys, every write refused, the day's write cap), the last resort.
// With a pretend R2 bucket in memory answering the uploader's signed requests (no network). Until 2026-12-07 the same
// cases ran against a pretend one.com over SFTP (docs/cloudflare-move.md step 3); the folder and link cases went with it.
// Run: node tools/upload-check.mjs     exit code 0: all hold; 1: one failed
import { createUploader, MARK, NAME, order, uploadStuck, STUCK_MS, DATA_HEADERS, markerCheck } from '../fetcher/upload.mjs';
import { r2Settings, DATA_BUCKET } from '../fetcher/r2.mjs';
import { createShelf, KINDS, lateKinds, useTuning, timesOf, keepOf } from '../fetcher/files.mjs';
import { readTuning } from '../fetcher/tuning.mjs';
import { historyName, historySlot } from '../src/live-file.js';

const wait = ms => new Promise(r => setTimeout(r, ms));
const ACCOUNT = '0123456789abcdef0123456789abcdef';
const cfg = { R2_ACCOUNT_ID: ACCOUNT, R2_ACCESS_KEY_ID: 'k', R2_SECRET_ACCESS_KEY: 's' };
const xml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');

// A pretend R2: key -> { body, headers }. Every request is logged in `ops` as [method, key, query].
// Controls: failWrites(n, status, code): the next n PUTs answered so; answer(method, status, n, code): the next n of
// that method; silence(method, n): the next n of that method never answered (not even to their signal); slowPut(ms):
// the next PUT answered (and stored) late; page: list page size (2, so the continuation is used).
function bucket(entries = {}, { name = DATA_BUCKET } = {}) {
  const objects = new Map(Object.entries(entries).map(([k, v]) => [k, { body: Buffer.from(v), headers: {} }]));
  const ops = [], auth = [];
  let failWrites = 0, failStatus = 400, failCode = 'InvalidRequest', slow = 0;
  const answers = {}, silent = {};
  const res = (status, body = '', headers = {}) => new Response(status === 204 || status === 304 || body === null ? null : body, { status, headers });
  const error = (status, code) => res(status, `<?xml version="1.0"?><Error><Code>${code}</Code></Error>`);
  async function fetch(req) {
    const url = new URL(req.url);
    if (url.host !== `${ACCOUNT}.r2.cloudflarestorage.com`) throw new Error(`asked another host: ${url.host}`);
    const [, b, ...rest] = url.pathname.split('/');
    const key = rest.map(decodeURIComponent).join('/'), method = req.method, query = url.search.slice(1);
    ops.push([method, key, query]); auth.push(req.headers.get('authorization') ?? '');
    if (silent[method] > 0) { silent[method]--; return new Promise(() => {}); }
    const a = answers[method];
    if (a?.n > 0) { a.n--; return method === 'HEAD' ? res(a.status, null) : error(a.status, a.code); }
    if (b !== name) return method === 'HEAD' ? res(404, null) : error(404, 'NoSuchBucket');
    if (method === 'HEAD') return objects.has(key) ? res(200, null, { 'content-length': String(objects.get(key).body.length) }) : res(404, null);
    if (method === 'PUT') {
      if (failWrites > 0) { failWrites--; return error(failStatus, failCode); }
      const body = Buffer.from(await req.arrayBuffer()), headers = Object.fromEntries(req.headers);
      if (slow) { const ms = slow; slow = 0; await wait(ms); }
      objects.set(key, { body, headers }); return res(200);
    }
    if (method === 'DELETE') { objects.delete(key); return res(204); }
    if (method === 'GET' && url.searchParams.get('list-type') === '2') {
      const prefix = url.searchParams.get('prefix') ?? '', from = Number(url.searchParams.get('continuation-token') ?? 0);
      const all = [...objects.keys()].filter(k => k.startsWith(prefix) && !k.slice(prefix.length).includes('/')).sort();
      const page = all.slice(from, from + s.page), more = from + s.page < all.length;
      return res(200, `<?xml version="1.0"?><ListBucketResult><IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${from + s.page}</NextContinuationToken>` : ''}`
        + page.map(k => `<Contents><Key>${xml(k)}</Key><Size>${objects.get(k).body.length}</Size></Contents>`).join('') + '</ListBucketResult>');
    }
    return error(400, 'NotImplemented');
  }
  const s = { objects, ops, auth, fetch, page: 2,
    failWrites: (n, status = 400, code = 'InvalidRequest') => { failWrites = n; failStatus = status; failCode = code; },
    answer: (method, status, n = 1, code = '') => { answers[method] = { status, n, code }; },
    silence: (method, n = 1) => { silent[method] = n; }, slowPut: ms => { slow = ms; },
    puts: () => ops.filter(o => o[0] === 'PUT').map(o => o[1]), deletes: () => ops.filter(o => o[0] === 'DELETE').map(o => o[1]).sort() };
  return s;
}
const marked = (extra = {}) => ({ [MARK]: '', ...extra });
const live = { gz: Buffer.from('gz'), kind: 'live' };

let failed = 0;
const check = (name, ok, why = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` (${why})`}`); if (!ok) failed++; };
const start = (s, opts = {}) => { const logs = []; const up = createUploader(cfg, m => logs.push(m), { fetch: s.fetch, ...opts }); return { up, logs }; };
async function run(entries, steps, opts) {
  const s = bucket(entries);
  const { up, logs } = start(s, opts);
  await wait(30);
  await steps?.(up, s);
  await wait(30);
  const stats = up.stats();
  await up.close();
  return { ...s, logs, stats };
}

// 1. The settings.
for (const [what, c] of [['no account id', { ...cfg, R2_ACCOUNT_ID: '' }], ['an account id that is not one', { ...cfg, R2_ACCOUNT_ID: 'x/../y' }], ['no secret', { ...cfg, R2_SECRET_ACCESS_KEY: '' }]]) {
  let threw = false; try { r2Settings(c, '--upload'); } catch { threw = true; }
  check(`settings with ${what}: refused`, threw);
}

// 2. A marked bucket: the file arrives, packed, with its headers, signed for R2 ("auto", "s3"), nothing else written.
{
  const r = await run(marked(), async up => { up.add('live-123.json', live); await wait(30); });
  const o = r.objects.get('live-123.json');
  check('marked bucket: the file arrives as it was given (packed)', o?.body.equals(live.gz), JSON.stringify(r.ops));
  check('marked bucket: Content-Type, Content-Encoding gzip, Cache-Control 5 minutes', Object.entries(DATA_HEADERS).every(([k, v]) => o?.headers[k.toLowerCase()] === v), JSON.stringify(o?.headers));
  check('marked bucket: only that one write', JSON.stringify(r.puts()) === '["live-123.json"]', JSON.stringify(r.ops));
  check('every request signed for R2 (region auto, service s3)', r.auth.length > 0 && r.auth.every(a => /\/auto\/s3\/aws4_request/.test(a)), r.auth[0]);
}
// (a history file, made once and never changed: kept a day; 2026-12-08)
{
  const r = await run(marked(), async up => { up.add('history-123.json', { ...live, kind: 'history' }); await wait(30); });
  const o = r.objects.get('history-123.json');
  check(`a history file: Cache-Control a day, immutable ("${o?.headers['cache-control']}")`, o?.headers['cache-control'] === 'public, max-age=86400, immutable' && o.headers['content-encoding'] === 'gzip', JSON.stringify(r.ops));
}

// 3. A bucket that is not Spårat's, or keys refused: nothing at all is written, the reason is told.
{
  const r = await run({}, async up => { up.add('live-1.json', live); await wait(30); });
  check('no marker: nothing written', r.puts().length === 0, JSON.stringify(r.ops));
  check('no marker: the reason is told', /has no \.sparat-data/.test(r.stats.refused ?? '') && r.logs.some(l => /REFUSED/.test(l)), r.stats.refused);
  const s = bucket(marked()); s.answer('HEAD', 403);
  const { up, logs } = start(s); up.add('live-1.json', live); await wait(60);
  const st = up.stats(); await up.close();
  check('keys refused when looking for the marker: nothing written, said plainly', s.puts().length === 0 && st.loginRefused && /refused the keys/.test(st.lastError ?? '') && logs.some(l => /refused the keys.*600 s/.test(l)), JSON.stringify(st));
  const s5 = bucket(marked()); s5.answer('HEAD', 500);
  const u5 = start(s5); u5.up.add('live-1.json', live); await wait(60);
  check('R2 failing when looking for the marker: nothing written yet', s5.puts().length === 0 && !u5.up.stats().connected);
  await wait(1100);
  check('... looked at again after 1 s: the file arrives', s5.objects.has('live-1.json') && u5.up.stats().connected, JSON.stringify(u5.up.stats()));
  await u5.up.close();
}

// 4. The self-check's look (nothing written).
{
  const s = bucket(marked()), e = bucket({});
  check('markerCheck: Spårat\'s bucket -> null; without the marker -> the reason; nothing written',
    await markerCheck(cfg, { fetch: s.fetch }) === null && /has no \.sparat-data/.test(await markerCheck(cfg, { fetch: e.fetch })) && s.puts().length === 0 && e.puts().length === 0);
}

// 5. Names: only the fetcher's own.
{
  const r = await run(marked(), async up => {
    up.add('../../rangner/index.html', live); up.add('.htaccess', live); up.add('index.html', live);
    up.remove('index.html'); up.remove(`../${MARK}`); up.remove(MARK); up.remove('live-1.json.tmp');
    await wait(30);
  });
  check('odd names to write: refused', r.puts().length === 0, JSON.stringify(r.ops));
  check('odd names to delete: refused (the marker too)', r.deletes().length === 0 && r.logs.filter(l => /refused to/.test(l)).length === 6, r.logs.join(' | '));   // index.html is told once
}

// 6. The sweep removes only old files of its own, reading every page of the list.
{
  const r = await run(marked({ 'other.json.tmp': 'x', 'index.html': 'x', 'live-1.json': 'x', 'live-1.json.tmp': 'x', 'notes.json': 'x', 'robots.txt': 'x' }),
    async up => { up.sweep(); await wait(60); });
  check('sweep: only its own old files', JSON.stringify(r.deletes()) === '["live-1.json"]', JSON.stringify(r.deletes()));
  check('sweep: the list read page by page (continuation)', r.ops.filter(o => o[0] === 'GET' && /list-type=2/.test(o[2])).length >= 4, JSON.stringify(r.ops.filter(o => o[0] === 'GET')));
}

// 6b. The day's history files (2026-11-22): the sweep keeps today's, also those an earlier run made, and removes those
// past their keep time.
{
  const slot = historySlot(Date.now());
  const today = historyName(slot - 4), old = historyName(slot - 3 * 96);
  const r = await run(marked({ [today]: 'x', [old]: 'x' }), async up => { up.sweep(); await wait(40); });
  check('sweep: today\'s history from an earlier run kept, three days old removed', r.objects.has(today) && JSON.stringify(r.deletes()) === JSON.stringify([old]), JSON.stringify(r.deletes()));
  check('history names allowed, odd ones not', NAME.test('history-1958400.json') && !NAME.test('history-x.json') && !NAME.test('history-12.json.gz'));
}

// 8. The marker gone: the next sweep (or the next look after a break) means nothing more is written.
{
  const s = bucket(marked());
  const { up } = start(s);
  await wait(30); up.add('live-7.json', live); await wait(30);
  s.objects.delete(MARK); up.sweep(); await wait(60);
  up.add('live-8.json', live); await wait(30);
  const st = up.stats(); await up.close();
  check('marker removed: the first file arrived', s.objects.has('live-7.json'));
  check('marker removed: the sweep looked and refused, nothing more written', /no \.sparat-data/.test(st.refused ?? '') && !s.objects.has('live-8.json'), st.refused);
  const s2 = bucket(marked());
  const u2 = start(s2);
  await wait(30); s2.objects.delete(MARK); u2.up.breakFor(10); await wait(1300);
  u2.up.add('live-9.json', live); await wait(30);
  check('marker removed during a break: refused at the next look', /has no \.sparat-data/.test(u2.up.stats().refused ?? '') && !s2.objects.has('live-9.json'));
  await u2.up.close();
}

// 9. After a break the map comes back first (2026-11-18): the newest live file first (2026-12-04, v1 review r7-3),
// then of the files waiting only the newest of each kind made before it, then newer files; deletes last; older never.
{
  const put = (name, kind) => ({ op: 'put', name, f: { kind, gz: Buffer.from(name) } });
  const q = [put('card-01-1.json', 'card-01'), put('live-1.json', 'live'), put('card-01-2.json', 'card-01'), { op: 'rm', name: 'stats-0.json' },
    put('passings-3.json', 'passings'), put('live-2.json', 'live'), { op: 'rm', name: 'card-01-1.json' }, { op: 'rm', name: 'live-1.json' },
    put('card-01-4.json', 'card-01')];
  const { jobs, skipped } = order(q);
  const got = jobs.map(j => `${j.op} ${j.name}`).join(', ');
  check('order: the live file, newest of each kind, newer files, deletes', got === 'put live-2.json, put card-01-2.json, put passings-3.json, put card-01-4.json, rm stats-0.json', got);
  check('order: older files skipped and counted', skipped === 2, String(skipped));
  const h = [put('history-10.json', 'history'), put('live-3.json', 'live'), put('history-11.json', 'history'), put('stats-1.json', 'stats'),
    put('stats-2.json', 'stats'), put('live-4.json', 'live'), put('history-12.json', 'history')];
  const hgot = order(h).jobs.map(j => j.name).join(', ');
  check('order: every waiting history file goes, after the live file', hgot === 'live-4.json, stats-2.json, history-10.json, history-11.json, history-12.json', hgot);
  check('order: nothing to reorder without a live file', order(q.slice(0, 1)).jobs.length === 1 && order([put('a-1.json', 'a'), put('a-2.json', 'a')]).jobs.length === 2);
  const round = [...['card', 'board', 'day'].flatMap(k => Array.from({ length: 32 }, (_, i) => put(`${k}-${String(i).padStart(2, '0')}-5.json`, `${k}-${String(i).padStart(2, '0')}`))),
    put('taps-add-5.json', 'taps-add'), put('live-6.json', 'live')];
  const r = order(round).jobs;
  check('order: after a tap round the live file goes first', r[0].name === 'live-6.json' && r.length === round.length, `${r[0].name} first of ${r.length}`);

  const s = bucket(marked());
  const { up } = start(s);
  await wait(30); up.breakFor(1500); await wait(30);
  for (const j of q) j.op === 'put' ? up.add(j.name, j.f) : up.remove(j.name);
  await wait(2500);
  const st = up.stats(); await up.close();
  const sent = s.puts().join(', ');
  check('after a break: only what the map needs, the live file first', sent === 'live-2.json, card-01-2.json, passings-3.json, card-01-4.json', sent);
  check('after a break: the skipped files counted', st.skipped + st.forgotten === 2 && st.waiting === 0, JSON.stringify(st));
}

// 10. Six hours without R2 (2026-11-19, TODO 40): the waiting list holds only what is still current. The fetcher's
// real shelf and kinds, a made-up clock.
{
  const s = bucket(marked());
  const { up } = start(s);
  await wait(30); const back = Date.now() + 8000; up.breakFor(8000); await wait(30);
  const sentBefore = new Set(s.puts());
  const shelf = createShelf({ onAdd: (n, f) => up.add(n, f), onRemove: n => up.remove(n) });
  const kinds = [...Object.entries(KINDS).map(([k, [every]]) => [k, every]),
    ...Array.from({ length: 32 }, (_, i) => String(i).padStart(2, '0')).flatMap(g => [[`card-${g}`, 16 * 60000], [`board-${g}`, 16 * 60000]])];
  const T0 = Math.floor(Date.now() / 5000) * 5000;
  let made = 0, most = 0;
  for (let t = T0; t <= T0 + 6 * 3600e3; t += 5000) {
    for (const [k, every] of kinds) if ((t - T0) % every === 0) { shelf.put(k, t, { k, t }); made++; }
    shelf.sweep(t);
    most = Math.max(most, up.stats().waiting);
  }
  const held = shelf.all().length;
  check('six hours offline: the waiting list stays small', most <= held + 200 && Date.now() < back, `at most ${most} waiting, ${held} files on the shelf, ${made} made; still offline: ${Date.now() < back}`);
  await wait(Math.max(0, back - Date.now()) + 2000);
  const st = up.stats(); await up.close();
  const liveName = Object.entries(shelf.names()).find(([k]) => k === 'live')[1];
  const named = Object.values(shelf.names());
  check('six hours offline, then back: every current file is there', named.every(n => s.objects.has(n)), named.filter(n => !s.objects.has(n)).join(', '));
  check('six hours offline, then back: only current files sent', s.puts().filter(n => !sentBefore.has(n)).length <= held && st.waiting === 0, JSON.stringify(st));
  check('six hours offline, then back: the newest live file is there', s.objects.has(liveName));
  const days = shelf.all().filter(([, f]) => f.kind === 'history').map(([n]) => n);
  check('six hours offline, then back: every history file of those hours is there', days.length > 0 && days.every(n => s.objects.has(n)), `${days.filter(n => !s.objects.has(n)).length} of ${days.length} missing`);
  console.log(`     (${made} files made in 6 h; at most ${most} waiting; ${st.forgotten} forgotten unsent; ${held} on the shelf)`);
}

// 11. A file R2 refuses is tried again, 3 times in all (2026-11-19, TODO 40).
{
  const s = bucket(marked());
  const { up, logs } = start(s, { tryAgainMs: 100 });
  await wait(30);
  s.failWrites(2);
  up.add('card-03-1.json', { kind: 'card-03', gz: Buffer.from('c') });
  await wait(600);
  check('refused twice: there on the third try', s.objects.has('card-03-1.json'), logs.join(' | '));
  s.failWrites(3);
  up.add('card-03-2.json', { kind: 'card-03', gz: Buffer.from('c') });
  await wait(600);
  check('refused three times: given up, said in the log', !s.objects.has('card-03-2.json') && logs.some(l => /card-03-2\.json.*given up after 3 tries/.test(l)), logs.join(' | '));
  s.failWrites(1);
  up.add('card-03-3.json', { kind: 'card-03', gz: Buffer.from('c') });
  await wait(20); up.remove('card-03-3.json'); await wait(400);
  const st = up.stats(); await up.close();
  check('refused, then let go of before the next try: not sent, nothing deleted', !s.objects.has('card-03-3.json') && !s.deletes().includes('card-03-3.json') && st.waiting === 0, JSON.stringify(st));
}

// 11b. What R2's answers mean (the uploader's own waiting, not aws4fetch's retries): a 500 or 429 is line trouble:
// asked once, not a try, sent after the next look; 403 is refused keys (no restart); NoSuchBucket refuses the bucket.
{
  for (const status of [500, 429]) {
    const s = bucket(marked());
    const { up, logs } = start(s);
    await wait(30);
    s.answer('PUT', status);
    up.add('stats-1.json', { kind: 'stats', gz: Buffer.from('s') });
    await wait(80);
    check(`a PUT answered ${status}: asked once (no hidden retries), no try used`, s.puts().length === 1 && !logs.some(l => /trying again|given up/.test(l)) && !up.stats().connected, JSON.stringify(s.ops));
    await wait(1200);
    check(`a PUT answered ${status}: sent after the next look`, s.objects.has('stats-1.json') && up.stats().connected && up.stats().waiting === 0, JSON.stringify(up.stats()));
    await up.close();
  }
  const s = bucket(marked());
  const { up } = start(s);
  await wait(30);
  s.answer('PUT', 403, 1, 'AccessDenied');
  up.add('stats-2.json', { kind: 'stats', gz: Buffer.from('s') });
  await wait(80);
  const st = up.stats();
  check('a PUT answered 403: keys refused, looked at again in 10 minutes, no restart', st.loginRefused && !st.connected && !uploadStuck({ ...st, lastOkAt: 0 }, { now: Date.now(), since: 0, lastRecordAt: Date.now() }), JSON.stringify(st));
  await up.close();
  const b = bucket(marked());
  const u = start(b);
  await wait(30);
  b.answer('PUT', 404, 1, 'NoSuchBucket');
  u.up.add('stats-3.json', { kind: 'stats', gz: Buffer.from('s') });
  await wait(80);
  check('a PUT answered NoSuchBucket: the bucket refused, nothing more written', /is not there/.test(u.up.stats().refused ?? ''), JSON.stringify(u.up.stats()));
  await u.up.close();
}

// 12. The live file names only files that are in the bucket (2026-11-21, TODO 40's rest).
{
  const s = bucket(marked());
  const { up, logs } = start(s, { tryAgainMs: 100 });
  const shelf = createShelf({ onAdd: (n, f) => up.add(n, f), onRemove: n => up.remove(n) });
  await wait(30);
  const T0 = 1_800_000_000_000;
  const a = shelf.put('stats', T0, { a: 1 }); shelf.put('disruptions', T0, { d: 1 });
  await wait(100);
  check('named once uploaded', up.names().stats === a && Boolean(up.names().disruptions) && !('live' in up.names()), JSON.stringify(up.names()));
  s.failWrites(3);
  const b = shelf.put('stats', T0 + 300000, { b: 1 });
  check('on its way: not named yet', up.names().stats === a, JSON.stringify(up.names()));
  await wait(600);
  check('refused 3 times: never named, the one before still is', !s.objects.has(b) && up.names().stats === a && logs.some(l => l.includes(`${b}: `) && /given up/.test(l)), JSON.stringify(up.names()) + ' | ' + logs.join(' | '));
  const c = shelf.put('stats', T0 + 600000, { c: 1 });
  await wait(100);
  check('the next one uploaded: named', up.names().stats === c && s.objects.has(c), JSON.stringify(up.names()));
  up.breakFor(300); await wait(30);
  const d = shelf.put('stats', T0 + 900000, { d: 1 });
  await wait(100);
  check('offline: the newest is not named until it is there', up.names().stats === c, JSON.stringify(up.names()));
  await wait(1500);
  check('back: named', up.names().stats === d && s.objects.has(d), JSON.stringify(up.names()));
  shelf.sweep(T0 + 900000 + 11 * 60000);
  await wait(100);
  const st = up.stats();
  check('a file let go of is never named', up.names().stats === d && !s.objects.has(c) && st.waiting === 0, JSON.stringify(up.names()) + JSON.stringify(st));
  await up.close();
}

// TODO 69 (2026-11-24: one write never answered held the uploads 90 minutes): past the time limit the line counts as
// broken, R2 is looked at again and the file goes; a list that never answers does the same.
{
  const s = bucket(marked());
  const { up, logs } = start(s, { callMs: 200 });
  await wait(30);
  s.silence('PUT');
  up.add('live-200.json', live);
  await wait(100);
  check('silent write: still waiting before the limit', !s.objects.has('live-200.json') && up.stats().reconnects === 0, JSON.stringify(up.stats()));
  await wait(1400);   // 200 ms limit, 1 s before looking again
  const st = up.stats();
  check('silent write: looked at again after the limit, the file arrives', s.objects.has('live-200.json') && st.reconnects === 1 && st.connected && st.waiting === 0, JSON.stringify(st));
  check('silent write: told in the log', logs.some(l => /no answer in 0\.2 s/.test(l)), logs.join(' | '));
  s.silence('GET');
  up.sweep(); await wait(300);
  up.add('live-202.json', live); await wait(1300);
  check('a sweep with no answer: looked at again, uploads go on', up.stats().reconnects === 2 && s.objects.has('live-202.json'), JSON.stringify(up.stats()));
  await up.close();
}

// The hang review (2026-11-24): the first look never answered (finding 1); a write answered only after the session was
// replaced (finding 2: counted once, nothing given up); the fetcher's last resort (finding 3).
{
  const s = bucket(marked());
  s.silence('HEAD');
  const { up, logs } = start(s, { callMs: 200 });
  up.add('live-300.json', live);
  await wait(1500);
  check('no answer to the first look: looked at again, the file arrives', s.objects.has('live-300.json') && up.stats().reconnects === 1 && up.stats().connected, JSON.stringify(up.stats()) + ' | ' + logs.join(' | '));
  await up.close();
}
{
  const s = bucket(marked());
  const { up, logs } = start(s, { callMs: 3000 });
  await wait(30);
  const before = up.stats();
  s.slowPut(1600);
  up.add('live-301.json', live);
  await wait(50);
  up.breakFor(10);
  await wait(2500);
  const st = up.stats();
  check('a late answer after a break: counted once, nothing given up or retried', s.objects.has('live-301.json') && st.ok - before.ok === 1 && st.waiting === 0 &&
    !logs.some(l => /trying again|given up/.test(l)), JSON.stringify(st) + ' | ' + logs.join(' | '));
  up.add('live-302.json', live); await wait(50);
  check('and the uploads go on', s.objects.has('live-302.json'), JSON.stringify(up.stats()));
  await up.close();
}
{
  const now = 1e12, since = now - 60 * 60000, fresh = now - 10000;
  const st = (o = {}) => ({ refused: null, loginRefused: false, lastOkAt: now - STUCK_MS - 1000, ...o });
  check('last resort: no upload for 10 min while Trafikverket answers: restart', uploadStuck(st(), { now, since, lastRecordAt: fresh }));
  check('last resort: an upload 9 min ago: no', !uploadStuck(st({ lastOkAt: now - 9 * 60000 }), { now, since, lastRecordAt: fresh }));
  check('last resort: just started, nothing yet: not before 10 min', !uploadStuck(st({ lastOkAt: null }), { now, since: now - 5 * 60000, lastRecordAt: fresh }) &&
    uploadStuck(st({ lastOkAt: null }), { now, since: now - 11 * 60000, lastRecordAt: fresh }));
  check('last resort: the internet out (no positions for 3 min): no', !uploadStuck(st(), { now, since, lastRecordAt: now - 3 * 60000 }) && !uploadStuck(st(), { now, since, lastRecordAt: null }));
  check('last resort: R2 down, every look failing anew: no (the shelf keeps the files)', !uploadStuck(st({ connected: false, lastErrorAt: now - 40000 }), { now, since, lastRecordAt: fresh }));
  check('last resort: not connected and no new failure for 3 min (a hung look): restart', uploadStuck(st({ connected: false, lastErrorAt: now - 4 * 60000 }), { now, since, lastRecordAt: fresh }));
  check('last resort: connected, puts failing, nothing through: restart', uploadStuck(st({ connected: true, lastErrorAt: now - 10000 }), { now, since, lastRecordAt: fresh }));
  check('last resort: the bucket or the keys refused, or the write cap reached: no (a restart can\'t help)', !uploadStuck(st({ refused: 'x' }), { now, since, lastRecordAt: fresh })
    && !uploadStuck(st({ loginRefused: true }), { now, since, lastRecordAt: fresh }) && !uploadStuck(st({ writeCap: now - 60000 }), { now, since, lastRecordAt: fresh }));
  check('last resort: connected, R2 refusing every write just now: no',
    !uploadStuck(st({ connected: true, lastErrorAt: now - 10000, writesRefused: 'x', writeRefusedAt: now - 50000 }), { now, since, lastRecordAt: fresh }));
  check('last resort: writes refused, but no new refusal for 4 min and nothing through: restart',
    uploadStuck(st({ connected: true, lastErrorAt: now - 4 * 60000, writesRefused: 'x', writeRefusedAt: now - 4 * 60000 }), { now, since, lastRecordAt: fresh }));
}

// 13. Every write refused (2026-12-05, v1 review r7-9; at one.com its web space full): a state of its own, no restart,
// one file tried at a slow pace, over by itself when writes work again.
{
  const s = bucket(marked());
  const { up, logs } = start(s, { tryAgainMs: 20, refusedAfterMs: 300, refusedTryMs: 200 });
  await wait(30);
  up.add('live-400.json', live); await wait(30);
  const okBefore = up.stats().ok;
  s.failWrites(1e9);
  let n = 400;
  const make = setInterval(() => { n++; up.add(`live-${n}.json`, live); up.remove(`live-${n - 2}.json`); }, 50);
  await wait(900);
  const st = up.stats();
  check('every write refused: its own state in the status, still connected', st.connected === true && /400 InvalidRequest/.test(st.writesRefused ?? '') && st.writesRefusedSince > 0 && st.ok === okBefore, JSON.stringify(st));
  check('every write refused: no restart (the fetcher\'s last resort says no)', !uploadStuck({ ...st, lastOkAt: Date.now() - STUCK_MS - 1000 }, { now: Date.now(), since: Date.now() - 3600000, lastRecordAt: Date.now() }), JSON.stringify(st));
  check('every write refused: said once in the log', logs.filter(l => /refused every write/.test(l)).length === 1, logs.join(' | '));
  await wait(700);
  const later = up.stats();
  check(`every write refused: one file tried at a slow pace (${later.failed - st.failed} tries in 0.7 s), the waiting list does not grow (${st.waiting}, then ${later.waiting})`,
    later.failed - st.failed >= 1 && later.failed - st.failed <= 5 && later.waiting <= st.waiting + 2 && later.waiting <= 15 && Boolean(later.writesRefused), JSON.stringify(later));
  s.failWrites(0);
  await wait(500);
  clearInterval(make);
  await wait(100);
  const back = up.stats();
  check('writes work again: the state is over by itself, the newest live file is there, nothing waits', back.writesRefused === null && back.writesRefusedSince === null && back.ok > okBefore
    && s.objects.has(`live-${n}.json`) && back.waiting === 0 && logs.some(l => /takes writes again/.test(l)), JSON.stringify(back) + ' | ' + logs.slice(-3).join(' | '));
  up.add('stats-401.json', { kind: 'stats', gz: Buffer.from('s') }); await wait(30);
  check('writes work again: the next file goes at once', s.objects.has('stats-401.json'));
  s.failWrites(3);
  up.add('card-05-1.json', { kind: 'card-05', gz: Buffer.from('c') });
  await wait(400);
  up.add('stats-402.json', { kind: 'stats', gz: Buffer.from('s') }); await wait(30);
  const one = up.stats(); await up.close();
  check('one file refused 3 times, others arriving: not that state', one.writesRefused === null && s.objects.has('stats-402.json') && logs.some(l => /card-05-1\.json.*given up after 3 tries/.test(l)), JSON.stringify(one));
}

// 13b. Its first minute (2026-12-05): a file refused while files of several names are refused in a row is not a try.
{
  const s = bucket(marked());
  const { up, logs } = start(s, { tryAgainMs: 20, refusedAfterMs: 300, refusedTryMs: 200 });
  await wait(30);
  up.add('live-500.json', live); await wait(30);
  const slot = historySlot(Date.now()), hist = k => ({ kind: 'history', gz: Buffer.from(`h${k}`) });
  const [h0, h1, h2] = [3, 2, 1].map(k => historyName(slot - k));
  s.failWrites(1e9);
  up.add(h0, hist(0)); up.add(h1, hist(1));
  let n = 500;
  const make = setInterval(() => { n++; up.add(`live-${n}.json`, live); up.remove(`live-${n - 2}.json`); }, 50);
  await wait(120);
  up.add(h2, hist(2));
  check('every write refused, its first minute: no file is given up', !logs.some(l => /given up after/.test(l)), logs.join(' | '));
  await wait(900);
  const st = up.stats();
  check('every write refused, its first minute: then the state, and still no file given up', Boolean(st.writesRefused) && !logs.some(l => /given up after/.test(l)) && ![h0, h1, h2].some(h => s.objects.has(h)),
    JSON.stringify(st) + ' | ' + logs.join(' | '));
  s.failWrites(0);
  await wait(500);
  clearInterval(make);
  await wait(100);
  const back = up.stats();
  const missing = [h0, h1, h2].filter(h => !s.objects.has(h));
  check('writes work again: the history files refused in the first minute are there', missing.length === 0, `missing: ${missing.join(', ')}`);
  check('writes work again: the newest live file is there, nothing waits', back.writesRefused === null && s.objects.has(`live-${n}.json`) && back.waiting === 0, JSON.stringify(back));
  await up.close();
}

// 14. A kind never made after a restart (2026-12-05, Codex's point 4).
{
  const now = 1_800_000_000_000, MIN = 60000;
  const expect = ['stations', 'daysum', 'disruptions'];
  const names = { live: 'live-1.json', disruptions: `disruptions-${now - 2 * MIN}.json` };
  const late = lateKinds(names, now, { since: now - 25 * MIN, expect });
  check('never made: late 25 minutes after the start (stations, daysum), said as never made; a kind made is not',
    late.map(k => k.kind).sort().join() === 'daysum,stations' && late.every(k => k.never === true && k.age === 25 * 60) && late.find(k => k.kind === 'stations').every === 86400, JSON.stringify(late));
  check('never made: not in the first 20 minutes', lateKinds(names, now, { since: now - 19 * MIN, expect }).length === 0);
  check('never made: only the kinds this fetcher makes', lateKinds(names, now, { since: now - 25 * MIN, expect: ['daysum'] }).map(k => k.kind).join() === 'daysum'
    && lateKinds(names, now).length === 0 && lateKinds(names, now, { since: now - 25 * MIN }).length === 0);
  const older = lateKinds({ stations: `stations-${now - 80 * 3600000}.json` }, now, { since: now - 90 * 3600000, expect });
  check('a kind made and then stopped is late as before (not "never")', older.find(k => k.kind === 'stations')?.never === undefined && older.some(k => k.kind === 'stations'), JSON.stringify(older));

  const t = Date.now(), H = 3600000;
  const before = `stations-${t - 30 * H}.json`, older2 = `stations-${t - 54 * H}.json`, oldDis = `disruptions-${t - 20 * MIN}.json`, oldCard = `card-07-${t - 40 * MIN}.json`;
  const s = bucket(marked({ [before]: 'x', [older2]: 'x', [oldDis]: 'x', [oldCard]: 'x', 'live-1.json': 'x', 'stations-1.json.tmp': 'x' }));
  const { up } = start(s);
  await wait(30);
  const newDis = `disruptions-${t}.json`;
  up.add(newDis, { kind: 'disruptions', gz: Buffer.from('d') }); await wait(30);
  up.sweep(); await wait(60);
  check('the first sweep after a restart: the last stations file from before stays (none made anew), and a group file\'s',
    s.objects.has(before) && s.objects.has(oldCard), JSON.stringify(s.deletes()));
  check('the first sweep after a restart: older files of that kind, a kind made anew and live files go; other names are not touched',
    JSON.stringify(s.deletes()) === JSON.stringify([oldDis, 'live-1.json', older2].sort()) && s.objects.has(newDis) && s.objects.has('stations-1.json.tmp'), JSON.stringify(s.deletes()));
  check('a card file kept from before is not named by this run', up.names()['card-07'] === undefined && up.names().disruptions === newDis, JSON.stringify(up.names()));
  const newSt = `stations-${t + 1}.json`;
  up.add(newSt, { kind: 'stations', gz: Buffer.from('s') }); await wait(30);
  up.sweep(); await wait(60);
  check('a new stations file is up: the one from before goes at the next sweep', !s.objects.has(before) && s.objects.has(newSt) && s.objects.has(oldCard) && up.names().stations === newSt, JSON.stringify(s.deletes()));
  await up.close();
}

// 15. The stations file from before the restart is named too (2026-12-05, the rest of Codex's point 4).
{
  const t = Date.now(), H = 3600000, MIN = 60000;
  const st = `stations-${t - 30 * H}.json`, stOlder = `stations-${t - 54 * H}.json`, sum = `daysum-${t - 20 * MIN}.json`;
  const others = [`disruptions-${t - 20 * MIN}.json`, `stats-${t - 20 * MIN}.json`, `passings-${t - 20 * MIN}.json`, `planned-${t - 20 * MIN}.json`, `arrivals-${t - 20 * MIN}.json`,
    `card-07-${t - 20 * MIN}.json`, `board-07-${t - 20 * MIN}.json`, `day-07-${t - 20 * MIN}.json`, `taps-add-${t - 20 * MIN}.json`, `taps-index-${t - 20 * MIN}.json`, `messages-${t - 20 * MIN}.json`];
  const s = bucket(marked(Object.fromEntries([st, stOlder, sum, ...others].map(n => [n, 'x']))));
  const { up } = start(s);
  await wait(30);
  const newDis = `disruptions-${t}.json`;
  up.add(newDis, { kind: 'disruptions', gz: Buffer.from('d') }); await wait(30);
  check('before the bucket has been listed: only this run\'s own files are named', JSON.stringify(up.names()) === JSON.stringify({ disruptions: newDis }), JSON.stringify(up.names()));
  up.sweep(); await wait(80);
  const n1 = up.names();
  check('after a restart with no stations made: the newest stations file from before is named, and it is there', n1.stations === st && s.objects.has(st), JSON.stringify(n1));
  check('... and the day\'s overview from before (20 minutes old)', n1.daysum === sum && s.objects.has(sum), JSON.stringify(n1));
  check('... and nothing else from before', JSON.stringify(Object.keys(n1).sort()) === JSON.stringify(['daysum', 'disruptions', 'stations']) && n1.disruptions === newDis, JSON.stringify(n1));
  check('the name is a plain file name of its kind, as a page reads it', NAME.test(n1.stations) && /^stations-\d+\.json$/.test(n1.stations));
  const newSt = `stations-${t + 1}.json`;
  up.add(newSt, { kind: 'stations', gz: Buffer.from('s') }); await wait(30);
  check('this run\'s own stations file is up: it is the one named, at once', up.names().stations === newSt && up.names().daysum === sum, JSON.stringify(up.names()));
  up.sweep(); await wait(80);
  check('... and the one from before goes at the next sweep, the overview from before stays named', !s.objects.has(st) && up.names().stations === newSt && up.names().daysum === sum && s.objects.has(sum), JSON.stringify(up.names()));
  await up.close();

  const oldSum = `daysum-${t - 25 * H}.json`;
  const s2 = bucket(marked({ [oldSum]: 'x', [st]: 'x' }));
  const u2 = start(s2);
  await wait(30);
  u2.up.sweep(); await wait(60);
  check('an overview from before more than a day old: not named (the stations are, whatever their age)', u2.up.names().daysum === undefined && u2.up.names().stations === st && s2.objects.has(oldSum), JSON.stringify(u2.up.names()));
  s2.objects.delete(st);
  u2.up.sweep(); await wait(60);
  check('a file from before that is gone from the bucket is no longer named', u2.up.names().stations === undefined, JSON.stringify(u2.up.names()));
  await u2.up.close();
}

// 16. The day's write cap (cost guard 4, 2026-12-07): past it nothing more is written that day, deletes go on, it is
// told once, and the next Swedish day writes again.
{
  let clock = Date.parse('2026-12-07T12:00:00Z');
  const s = bucket(marked());
  const { up, logs } = start(s, { writeCap: 3, now: () => clock });
  await wait(30);
  for (let i = 1; i <= 5; i++) up.add(`stats-${i}.json`, { kind: 'stats', gz: Buffer.from('s') });
  await wait(80);
  const st = up.stats();
  check('write cap: 3 written, then nothing more', s.puts().length === 3 && st.writesToday === 3 && st.writeCap === clock, JSON.stringify(st));
  check('write cap: told once in the log', logs.filter(l => /WRITE CAP/.test(l)).length === 1, logs.join(' | '));
  up.remove('stats-1.json'); await wait(50);
  check('write cap: deletes still go', s.deletes().includes('stats-1.json'), JSON.stringify(s.ops));
  check('write cap: no restart for it', !uploadStuck({ ...up.stats(), lastOkAt: 0 }, { now: Date.now(), since: 0, lastRecordAt: Date.now() }));
  clock = Date.parse('2026-12-07T23:30:00Z');   // 00:30 the next day in Sweden
  up.add('stats-6.json', { kind: 'stats', gz: Buffer.from('s') }); await wait(80);
  const st2 = up.stats(); await up.close();
  check('write cap: the next Swedish day writes again', s.objects.has('stats-6.json') && st2.writeCap === null && logs.some(l => /a new day: writing again/.test(l)), JSON.stringify(st2));
}

// 17. Over a restart (2026-12-08, the review of the move): the day's writes and the history files not yet sent are kept
// in the state folder.
{
  const { mkdtempSync, existsSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'upload-check-'));
  try {
    let clock = Date.parse('2026-12-08T12:00:00Z');
    const s = bucket(marked());
    const a = start(s, { stateDir: dir, now: () => clock });
    await wait(30);
    for (let i = 1; i <= 150; i++) a.up.add(`stats-${i}.json`, { kind: 'stats', gz: Buffer.from('s') });
    // (until all 150 are written, at most 10 s: a fixed 200 ms saw 100 of 150 on a busy PC, 2026-12-08)
    for (let t = 0; t < 200 && a.up.stats().writesToday < 150; t++) await wait(50);
    await a.up.close();
    const b = start(s, { stateDir: dir, now: () => clock });
    const kept = b.up.stats().writesToday; await b.up.close();
    clock = Date.parse('2026-12-08T23:30:00Z');   // 00:30 the next day in Sweden
    const c = start(s, { stateDir: dir, now: () => clock });
    const next = c.up.stats().writesToday; await c.up.close();
    check(`over a restart: the day's writes kept (${kept} of 150), a new day from 0 (${next})`, kept === 150 && next === 0 && b.logs.some(l => /150 writes today before this start/.test(l)), b.logs.join(' | '));

    // A history file while R2 is out (500 to every write), then a restart: sent at the new start, its copy gone.
    const slot = historySlot(Date.now()) - 1, name = historyName(slot);
    const down = bucket(marked());
    down.answer('PUT', 500, 1000);
    const d = start(down, { stateDir: dir });
    await wait(30);
    d.up.add(name, { kind: 'history', gz: Buffer.from('h') });
    await wait(50);
    const waiting = existsSync(join(dir, 'unsent', name));
    await d.up.close();
    const up = bucket(marked());
    const e = start(up, { stateDir: dir });
    await wait(80);
    await e.up.close();
    check(`over a restart: a history file R2 never got is kept (${waiting}), sent at the next start, its copy then gone`,
      waiting && up.objects.has(name) && !existsSync(join(dir, 'unsent', name)) && e.logs.some(l => /1 history file\(s\) not sent before this start/.test(l)), e.logs.join(' | '));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
// 18. A slow R2 (every write 60 ms, a live file every 30 ms): the other files still go (one after each live file).
{
  const s = bucket(marked());
  const slowFetch = async req => { if (req.method === 'PUT') await wait(60); return s.fetch(req); };
  const { up } = start(s, { fetch: slowFetch });
  await wait(30);
  for (let i = 1; i <= 3; i++) up.add(`stats-${i}.json`, { kind: 'stats', gz: Buffer.from('s') });
  for (let i = 0; i < 30; i++) { up.add(`live-${1000 + i}.json`, live); await wait(30); }
  await wait(100);
  await up.close();
  const stats = s.puts().filter(n => n.startsWith('stats-'));
  check(`a slow R2: the other files still go between the live files (${stats.length} of 3)`, stats.length >= 1 && s.puts().some(n => n.startsWith('live-')), s.puts().join(' '));
}
// 19. A clock far off: R2 refuses the signature (403, its Date 20 minutes from this computer's): said as the clock, not
// as the keys; looked at again in 10 minutes, as refused keys.
{
  const s = bucket(marked());
  const off = async (req) => new Response(null, { status: 403, headers: { date: new Date(Date.now() + 20 * 60000).toUTCString() } });
  const { up } = start(s, { fetch: off });
  await wait(50);
  const st = up.stats(); await up.close();
  check(`a clock 20 min off: told as the clock (${st.lastError?.slice(0, 80)}…)`, /clock is 20 min behind R2's/.test(st.lastError ?? '') && st.loginRefused === true && !s.puts().length, JSON.stringify(st));
}

// The rhythms the settings change (fetcher/tuning.mjs, 2026-12-07): ranges, the files' periods and keep times, the late
// kinds following them (the cap's own cases above, with the cap given as fetcher/main.mjs gives it).
{
  const logs = [];
  const n = readTuning({}, l => logs.push(l));
  check('settings: none given: the normal rhythms', n.tapRoundS === 30 && n.addsS === 60 && n.writeCap === 60000 && !n.set.length && !n.refused.length && !logs.length, JSON.stringify(n));
  const t = readTuning({ TUNE_TAP_ROUND_S: '60', TUNE_ADDS_S: ' 90 ', TUNE_WRITE_CAP: '40000' }, l => logs.push(l));
  check('settings: given in range: taken', t.tapRoundS === 60 && t.addsS === 90 && t.writeCap === 40000 && t.set.length === 3 && !t.refused.length, JSON.stringify(t));
  const bad = readTuning({ TUNE_TAP_ROUND_S: '10', TUNE_ADDS_S: '61.5', TUNE_WRITE_CAP: 'lots' }, l => logs.push(l));
  check('settings: out of range or not whole: refused, logged, the normal used', bad.tapRoundS === 30 && bad.addsS === 60 && bad.writeCap === 60000
    && bad.refused.length === 3 && logs.length === 3 && logs.every(l => /refused .*the normal/.test(l)), JSON.stringify(bad) + ' ' + logs.join(' | '));
  const MIN = 60000;
  useTuning({});
  const normal = ['card-07', 'taps-add', 'passings-add', 'planned-add', 'messages'].map(k => timesOf(k));
  check('settings: the normal rhythms keep the times as before (a group file every 16 min, kept 25; the -add files every minute, kept 3)',
    JSON.stringify(normal) === JSON.stringify([[16 * MIN, 25 * MIN], [30000, 3 * MIN], [MIN, 3 * MIN], [MIN, 3 * MIN], [2 * MIN, 5 * MIN]]) && keepOf('day-31') === 25 * MIN, JSON.stringify(normal));
  useTuning({ tapRoundS: 60, addsS: 120 });
  const slow = ['card-07', 'taps-add', 'passings-add', 'messages'].map(k => timesOf(k));
  check('settings: slower: every 32 min and kept 41 (still 9 min past the next), the changes kept 3.5, the -add files kept 4',
    JSON.stringify(slow) === JSON.stringify([[32 * MIN, 41 * MIN], [MIN, 3.5 * MIN], [2 * MIN, 4 * MIN], [2 * MIN, 5 * MIN]]) && keepOf('board-00') === 41 * MIN, JSON.stringify(slow));
  const now = Date.parse('2026-12-07T12:00:00Z');
  const names = { 'passings-add': `passings-add-${now - 5 * MIN}.json`, 'taps-add': `taps-add-${now - 4 * MIN}.json` };
  useTuning({});
  const lateNormal = lateKinds(names, now).map(k => k.kind).join();
  useTuning({ tapRoundS: 120, addsS: 120 });
  const lateSlow = lateKinds({ 'passings-add': `passings-add-${now - 11 * MIN}.json` }, now).map(k => `${k.kind} ${k.every}`).join();
  useTuning({});
  check('settings: "late" follows the rhythm (10 min at least; past 3 periods)', lateNormal === '' && lateSlow === 'passings-add 120', `${lateNormal} | ${lateSlow}`);
}

console.log(failed ? `${failed} failed` : 'upload-check: all hold');
process.exit(failed ? 1 : 0);
