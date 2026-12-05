// Share a train (Max's idea 1, build plan part 6): a link https://sparat.rangner.com/?train=<public number> that opens
// Spårat on that train (today's run: src/main.js openShared). In the app the phone's own share sheet (Capacitor's Share
// plugin, @capacitor/share 6.0.4); in a browser navigator.share where there is one; else the link is copied, with a
// short note. shareLink(number), shareTrain({ number, title, note }) -> Promise of how it went ('app' | 'browser' |
// 'copied' | 'shown' | 'cancelled').
//
// The number after a ? since 2026-12-05 (Max's iPhone: "Sharing is very bugged"); #train=<number> before, and such links
// still open. A # part is never sent to the server and the page does not load again when only it changes: a link opened
// a second time in the messenger's own browser, where the page was still open, showed the plain map; a ? part is kept
// by every chat and link checker, and the same link opened again loads the page anew (the address was cleaned of it).
import { isNative as native } from './layout.js';

export const PUBLIC_BASE = 'https://sparat.rangner.com/';
// The page's own address on the web (/dev/ shares /dev/ links, so a fix can be tried there before it is online; the
// PC's page its own); the app's page is local, so the public one there.
export const shareBase = () => (native() || !/^https?:$/.test(location.protocol)
  ? PUBLIC_BASE : `${location.origin}${location.pathname.replace(/[^/]*$/, '')}`);
export const shareLink = number => `${shareBase()}?train=${encodeURIComponent(String(number).replace(/\D/g, ''))}`;

export async function shareTrain({ number, title, text, note }) {
  const url = shareLink(number);
  const said = (how) => { if (import.meta.env?.DEV) window.__lastShare = { url, how }; return how; };
  if (native()) {
    try {
      const { Share } = await import('@capacitor/share');
      await Share.share({ title, text, url, dialogTitle: title });
      return said('app');
    } catch (e) {
      if (/cancel/i.test(String(e?.message ?? e))) return said('cancelled');
      /* not there: the browser's way below */
    }
  }
  if (typeof navigator.share === 'function') {
    try { await navigator.share({ title, text, url }); return said('browser'); } catch (e) {
      if (e?.name === 'AbortError') return said('cancelled');
      /* refused (no user gesture, not allowed): copy */
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    note?.('copied', url);
    return said('copied');
  } catch {
    note?.('shown', url);   // nothing can copy here: the link is shown
    return said('shown');
  }
}

// The shared train's number in the address, or null: ?train=<digits>, else (older links) #train=<digits>. trainStyle's
// own #train=toy|real|symbol is not one.
const digits = v => (v && /^\d{1,6}$/.test(v) ? v : null);
export function sharedNumber(hash = location.hash, search = location.search) {
  return digits(new URLSearchParams(String(search).slice(1)).get('train'))
    ?? digits(new URLSearchParams(String(hash).slice(1)).get('train'));
}
// The address with the shared train as ?train=<number> (keep) or without it (the rest kept, and the history entry's own
// state), as #view is dropped (src/map.js startView). An old #train= link is moved to ?train= at the start.
// Kept while its card is open (src/main.js), out once the card is closed: a phone's browser that brings the page back by
// loading its address again (the iPhone messenger's own browser, opened a second time: Max, 2026-12-05) opens the train
// again; taken out at once, as until then, it showed the plain map.
function writeShared(number) {
  const q = new URLSearchParams(location.search.slice(1)), h = new URLSearchParams(location.hash.slice(1));
  if (digits(q.get('train'))) q.delete('train');
  if (digits(h.get('train'))) h.delete('train');
  if (number) q.set('train', number);
  const search = q.toString(), rest = h.toString().replace(/%2F/g, '/');
  try { history.replaceState(history.state, '', `${location.pathname}${search ? `?${search}` : ''}${rest ? `#${rest}` : ''}`); } catch { /* (a sandboxed frame) */ }
}
export const keepShared = (number) => { if (digits(number)) writeShared(number); };
export function dropShared() { if (sharedNumber()) writeShared(null); }
