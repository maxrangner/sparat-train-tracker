// Reads the viewer count's lines from its Worker (count/worker.mjs, https://count.spårat.app; since 2026-12-07,
// docs/cloudflare-move.md step 6; until then count/i.php's day files over SFTP). Settings: COUNT_URL (the address the
// pages post to, …/i) and COUNT_SECRET (the reading key, made by tools/cloudflare.mjs apply).
//   createCountReader(cfg, { fetch, callMs }) -> { read(day, from) -> { text, lines, more } }
// from: the day's line number to start at; more: the Worker has more lines after these (read again from from + lines).
// No redirect is followed (the key goes to that address only); a request has a time limit.
export function createCountReader(cfg, { fetch = globalThis.fetch, callMs = 30000 } = {}) {
  if (!/^https:\/\/[^/]+\/i$/.test(cfg.COUNT_URL ?? '')) throw new Error('COUNT_URL must look like https://count.xn--sprat-nra.app/i');
  if (!cfg.COUNT_SECRET) throw new Error('COUNT_SECRET is missing in the settings file');
  const base = cfg.COUNT_URL.slice(0, -2);
  return {
    async read(day, from = 0) {
      const res = await fetch(`${base}/lines?day=${encodeURIComponent(day)}&from=${from}`, {
        headers: { 'x-count-secret': cfg.COUNT_SECRET }, redirect: 'error', signal: AbortSignal.timeout(callMs) });
      if (!res.ok) throw new Error(`the count answered ${res.status}${res.status === 403 ? ' (COUNT_SECRET wrong?)' : ''}`);
      const text = await res.text();
      return { text, lines: text ? text.split('\n').length - 1 : 0, more: res.headers.get('x-more') === '1' };
    },
  };
}
