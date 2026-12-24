// What the site can tell an installed app later (format-lock prep, step 2; Max, 2026-12-16: "If it doesn't function
// anymore it should say something like you need to update. If its just missing features, it can show a notification
// that goes away."). An app's code never changes once installed, so this had to be in the first public app.
// It is the `app` part of the site's notice.json (src/notice.js, read every 2 minutes; set by `node tools/deploy.mjs
// app`), all of it optional:
//   min     the oldest app version that still works ("0.16.0"): an older app says "Update Spårat" (the status pill, a
//           pill above the bar that stays, the connection screen with a button to the link)
//   newest  the newest app: an older one shows "A newer Spårat is available" above the bar, closable, once per version
//   link    where the update is (https only); none: the site the app came from (its notice.json's own address)
//   msg     a short text to every app: one text, or { sv, en }; closable, once per text
// Only the app shows these (the website is always the newest). A field of the wrong shape is as if missing; unknown
// fields are ignored. FOREVER: released apps read these names (docs/data.md, "What an installed app depends on").
// Plain JavaScript with no page parts (tools/deploy.mjs and tools/notice-check.mjs use it).
// Also: an app that hasn't reached its site for over an hour while the phone is online says so, with the same button
// (unreachable below): the case where the site moved and nothing can be told.

const VERSION = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;
export const isVersion = v => typeof v === 'string' && VERSION.test(v);
// a < b, for versions like 0.15.0 (false when either isn't one)
export function versionLess(a, b) {
  if (!isVersion(a) || !isVersion(b)) return false;
  const x = VERSION.exec(a).slice(1).map(Number), y = VERSION.exec(b).slice(1).map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i];
  return false;
}
export const MSG_MAX = 100;   // (4 lines of the pill on a phone, src/css/map.css .ln-wrap)
const text = s => (typeof s === 'string' && s.trim() && s.length <= MSG_MAX ? s.trim() : null);
const isLink = s => typeof s === 'string' && /^https:\/\/[^\s"'<>]+$/.test(s) && s.length <= 300;

// notice.json's contents -> { min, newest, link, msg } (each null when missing or of the wrong shape) or null.
export function appNotesOf(json) {
  const a = json && typeof json === 'object' ? json.app : null;
  if (!a || typeof a !== 'object' || Array.isArray(a)) return null;
  const msg = text(a.msg) ?? (a.msg && typeof a.msg === 'object' && !Array.isArray(a.msg) && (text(a.msg.sv) || text(a.msg.en))
    ? { sv: text(a.msg.sv), en: text(a.msg.en) } : null);
  return { min: isVersion(a.min) ? a.min : null, newest: isVersion(a.newest) ? a.newest : null, link: isLink(a.link) ? a.link : null, msg };
}
// The message in a language ('sv' | 'en'): the other one when it has only that.
export const msgIn = (msg, lang) => (!msg ? null : typeof msg === 'string' ? msg : (lang === 'sv' ? msg.sv ?? msg.en : msg.en ?? msg.sv));
// The key a closed message is remembered by (its words, both languages).
export const msgKey = msg => (!msg ? null : typeof msg === 'string' ? msg : `${msg.sv ?? ''}\u0001${msg.en ?? ''}`);

// What an app of `version` shows. closed: { newest, msg } the newest version and the message key closed last.
// -> { mustUpdate, newer (the version to tell of, or null), msg (or null) }
export function appNotesState(notes, version, closed = {}) {
  if (!notes || !isVersion(version)) return { mustUpdate: false, newer: null, msg: null };
  const mustUpdate = versionLess(version, notes.min);
  const newer = !mustUpdate && versionLess(version, notes.newest) && closed.newest !== notes.newest ? notes.newest : null;
  const msg = notes.msg && closed.msg !== msgKey(notes.msg) ? notes.msg : null;
  return { mustUpdate, newer, msg };
}

// Not reached for long (see the top): the phone online, nothing read since this app started, at least a minute of
// trying, and the last time it did reach the site over an hour ago (or never). The hour counts time the app was closed
// too (kept: a released app whose site has gone must say so within a minute of being opened, nobody keeps it open an
// hour), so the cause may as well be the network (a hotel's Wi-Fi): the words say both (i18n appUnreachedText; the
// code review of 2026-12-17, finding 4).
export const UNREACHED_MS = 3600e3, TRYING_MS = 60e3;
export function unreachable({ online, readSinceStart, startedAt, reachedAt, t }) {
  if (!online || readSinceStart || t - startedAt < TRYING_MS) return false;
  return !Number.isFinite(reachedAt) || t - reachedAt > UNREACHED_MS;
}
