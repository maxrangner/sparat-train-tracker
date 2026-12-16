// The monitor's read of the newest file on the site (data.spårat.app; one.com until the move), as a viewer's page
// reads it (out of monitor/main.mjs 2026-12-05, so the self-check, monitor/self-check.mjs, reads the same way: it asked
// for headers only and said "answers" to anything).
// The newest finished 5-second live file, then up to three older ones (as the page will). The file itself is read, not
// only asked for (2026-12-05, the rest of Codex's point 1; decisions C16: until then a HEAD, so a 200 with an error
// page, an empty file or a body that can't be unpacked said nothing); an answer that isn't the file is let go unread.
// -> { status: 200 | another HTTP status | 404 (none of the four found) | 'error' (no answer at all),
//      age (s, the file's by its name; null: none found),
//      clockOff (this computer's clock minus the site's, s, from the answer's Date header, whole seconds; null: none),
//      bad (only with 200: why what came is not the live file of that name, monitor/rules.mjs liveFileProblem),
//      why (only with 'error': the fault's short name) }
import { liveFileProblem } from './rules.mjs';

const LIVE_MS = 5000;
const short = v => String(v).slice(0, 120).replace(/[<>&"'`]/g, '?');   // never page code, wherever it is shown

// The page itself, as a visitor opens it (2026-12-08, the review of the move: only the data was watched, so a page gone
// from the bucket, a broken URL rule or the page left paused said nothing). 200 with the map in it (id="map"), or why
// not. -> { status: 200 | another HTTP status | 'error', bad (only with 200: 'paused', the paused page; 'not the map
// page', something else), why (only with 'error') }
export async function readPage(pageUrl) {
  try {
    const res = await fetch(pageUrl, { signal: AbortSignal.timeout(10000), redirect: 'error' });
    if (res.status !== 200) { try { res.body?.cancel().catch(() => {}); } catch { /* nothing to let go */ } return { status: res.status }; }
    const text = (await res.text()).slice(0, 500000);
    if (/Spårat är pausat|Spårat is paused/.test(text)) return { status: 200, bad: 'paused' };
    if (!/id="map"/.test(text)) return { status: 200, bad: 'not the map page' };
    return { status: 200 };
  } catch (e) { return { status: 'error', why: short(e.cause?.code ?? e.message ?? 'no answer') }; }
}

export async function readNewest(dataUrl, now = Date.now()) {
  let status = 404, clockOff = null;
  // The Linux PC's clock against the site's: the files are named by this clock, and every viewer's page sets its own by
  // them (TODO 62, 2026-11-22: nothing checked it).
  const clockOf = (res) => { const d = Date.parse(res.headers.get('date') ?? ''); if (clockOff === null && Number.isFinite(d)) clockOff = Math.round((Date.now() - (d + 500)) / 1000); };
  const letGo = res => { try { res.body?.cancel().catch(() => {}); } catch { /* nothing to let go */ } };
  for (let back = 1; back <= 6; back++) {   // (30 s back: the fetcher may write one every 20 s, fetcher/tuning.mjs TUNE_LIVE_S)
    const slot = Math.floor(now / LIVE_MS) - back;
    try {
      const res = await fetch(`${dataUrl}live-${slot}.json`, { signal: AbortSignal.timeout(10000), headers: { 'Accept-Encoding': 'gzip' }, redirect: 'error' });
      status = res.status;
      clockOf(res);
      if (res.status === 200) {
        let bad;
        try { bad = liveFileProblem(await res.text(), slot); }
        catch (e) { bad = short(`its content could not be read: ${e.cause?.code ?? e.cause?.message ?? e.name ?? 'error'}`); }   // (cut off, or not unpackable)
        return { status: 200, age: Math.round((now - slot * LIVE_MS) / 1000), clockOff, ...(bad ? { bad } : {}) };
      }
      letGo(res);
      if (res.status !== 404) return { status: res.status, age: null, clockOff };
    } catch (e) { return { status: 'error', age: null, clockOff, why: short(e.cause?.code ?? e.message ?? 'no answer') }; }
  }
  return { status, age: null, clockOff };
}
