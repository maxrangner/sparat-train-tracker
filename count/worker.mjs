// Spårat's viewer count on Cloudflare (since 2026-12-07, docs/cloudflare-move.md step 6; until then count/i.php on
// one.com, Max 2026-11-23: "how many are using my app and site. Doesn't have to be exact, but ballpark is fine"; our
// own, no third party). A Worker at https://count.spårat.app, its lines in the D1 database "sparat" (the guard's).
//   POST /i       "I'm here" from an open page or app every 5 minutes while shown (src/count.js): the body is a random
//                 id, new each day, and a or s (app or site), nothing else. One line "<unix s> <id> <a|s>" is kept.
//                 204; 400 a wrong body; 405 another method; 507 the day is full; 500 the line could not be kept.
//                 No address, no cookie, no name is kept. Lines older than 8 days are dropped at a day's first line.
//   GET /lines?day=YYYY-MM-DD&from=k   the day's lines from its k-th on (at most LINES_PAGE; "x-more: 1" when there
//                 are more), for the fetcher (fetcher/count-reader.mjs, fetcher/viewers.mjs): only with the secret
//                 (x-count-secret: COUNT_SECRET), else 403.
//   GET /guard    the cost guard's state (guard/worker.mjs), open to anyone (nothing secret): for the monitor.
// A day takes at most LINES_MAX lines (anyone can post): D1's free plan writes 100,000 rows a day, and dropping a day
// 8 days later writes its rows again. 45,000 lines is about 3,750 viewer-hours a day; a fuller day the fetcher counts
// as "at least", as before.
// Tables (tools/cloudflare.mjs apply): lines(n INTEGER PRIMARY KEY, day, line); days(day PRIMARY KEY, first): the n of
// the day's first line, so the day's count is MAX(n) - first + 1 (one row read) and its k-th line is n = first + k.
export const LINES_MAX = 45000, LINES_PAGE = 20000, KEEP_DAYS = 8;
export const TABLES = ['CREATE TABLE IF NOT EXISTS lines (n INTEGER PRIMARY KEY, day TEXT NOT NULL, line TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS days (day TEXT PRIMARY KEY, first INTEGER NOT NULL)'];

const swedishDay = t => new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' });
const daysBefore = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) - n * 86400000).toISOString().slice(0, 10);
const HEAD = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const answer = (status, body = null, more = {}) => new Response(body, { status, headers: { ...HEAD, ...more } });
const same = (a, b) => {   // the secret compared without telling by time how much of it was right
  if (typeof a !== 'string' || typeof b !== 'string' || !b) return false;
  let d = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) d |= (a.charCodeAt(i) || 0) ^ b.charCodeAt(i);
  return d === 0;
};

export async function handle(request, env, now = Date.now()) {
  const url = new URL(request.url), method = request.method;
  if (url.pathname === '/i') {
    if (method === 'OPTIONS') return answer(204);
    if (method !== 'POST') return answer(405);
    // (a message without its size is refused too: the whole of it was read before being cut to 200 characters; 2026-12-08,
    // the review of the move. Cloudflare's rule lets only 14 bytes through: tools/cloudflare.mjs junkExpressions)
    const size = request.headers.get('content-length');
    if (size === null || !(Number(size) <= 200)) return answer(400);
    const m = /^([a-z0-9]{12}) ([as])$/.exec((await request.text()).slice(0, 200).trim());
    if (!m) return answer(400);
    const day = swedishDay(now);
    try {
      let row = await env.DB.prepare('SELECT first FROM days WHERE day = ?1').bind(day).first();
      if (!row) {
        // The day's first line: what is older than 8 days goes, then the day starts at the next n.
        const cut = daysBefore(day, KEEP_DAYS);
        await env.DB.prepare('DELETE FROM lines WHERE day < ?1').bind(cut).run();
        await env.DB.prepare('DELETE FROM days WHERE day < ?1').bind(cut).run();
        await env.DB.prepare('INSERT OR IGNORE INTO days (day, first) VALUES (?1, COALESCE((SELECT MAX(n) FROM lines), 0) + 1)').bind(day).run();
        row = await env.DB.prepare('SELECT first FROM days WHERE day = ?1').bind(day).first();
      }
      const last = (await env.DB.prepare('SELECT MAX(n) AS n FROM lines').first())?.n ?? 0;
      if (last - row.first + 1 >= LINES_MAX) return answer(507);
      await env.DB.prepare('INSERT INTO lines (day, line) VALUES (?1, ?2)').bind(day, `${Math.floor(now / 1000)} ${m[1]} ${m[2]}`).run();
      return answer(204);
    } catch { return answer(500); }
  }
  if (url.pathname === '/lines') {
    if (method !== 'GET') return answer(405);
    if (!same(request.headers.get('x-count-secret'), env.COUNT_SECRET)) return answer(403);
    const day = url.searchParams.get('day') ?? '', from = Number(url.searchParams.get('from') ?? 0);
    if (!/^\d{4}-\d\d-\d\d$/.test(day) || !Number.isInteger(from) || from < 0) return answer(400);
    const row = await env.DB.prepare('SELECT first FROM days WHERE day = ?1').bind(day).first();
    if (!row) return answer(200, '', { 'Content-Type': 'text/plain; charset=utf-8' });
    // (n from the day's own first to the next day's first: only the rows sent are read, D1 counts every row read)
    const { results } = await env.DB.prepare('SELECT line FROM lines WHERE n >= ?1 AND n < COALESCE((SELECT MIN(first) FROM days WHERE day > ?2), 9007199254740991) ORDER BY n LIMIT ?3')
      .bind(row.first + from, day, LINES_PAGE + 1).all();
    const more = results.length > LINES_PAGE;
    const text = results.slice(0, LINES_PAGE).map(r => r.line + '\n').join('');
    return answer(200, text, { 'Content-Type': 'text/plain; charset=utf-8', ...(more ? { 'x-more': '1' } : {}) });
  }
  if (url.pathname === '/guard') {
    if (method !== 'GET') return answer(405);
    // (since 2026-12-08, the review of the move: okAt, when the guard last read both counts, and the kind of its last
    // run's error, so the monitor can tell a guard that is blind; the error's own text stays in D1: this is public.
    // writesMonth: writes this month past the limit, apart from the hour's writesHigh; writesWhy apart from why)
    let g;
    try { g = await env.DB.prepare('SELECT * FROM guard WHERE id = 1').first(); } catch { return answer(503); }
    const kinds = g?.error ? [...new Set(String(g.error).split('; ').map(e => e.split(':')[0]).filter(k => ['state', 'counts', 'doors', 'page'].includes(k)))] : [];
    return answer(200, JSON.stringify(g ? { state: g.state, writesHigh: g.writes_high === 1, writesMonth: g.writes_month === 1, why: g.why ?? '',
      writesWhy: g.writes_why ?? '', at: g.at, okAt: g.ok_at ?? null, error: g.error ? kinds.join(', ') || 'other' : null } : { state: 'unknown' }),
      { 'Content-Type': 'application/json' });
  }
  return answer(404);
}

export default { fetch: (request, env) => handle(request, env) };
