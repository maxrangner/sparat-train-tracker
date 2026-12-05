// The settings, in one place. A value comes from the address (#train=toy&accent=ocean&toysize=80&toyzoom=12&realsize=2&toyclose=6&realclose=2.5&truesize=1&boardrows=20&symbol=triangle&theme=dark&lang=en),
// else from what was chosen in the menu's Settings (remembered on this phone/browser), else these defaults.
// Read them where they are used, each time, so a change takes effect without a reload where the code allows it.
// The phone's language at first start: Swedish if it is Swedish, otherwise English (Max, 2026-11-12).
import { ACCENTS, DEFAULT_ACCENT, cssVars } from './colours.js';

const phoneLang = () => (String(globalThis.navigator?.languages?.[0] ?? globalThis.navigator?.language ?? '').toLowerCase().startsWith('sv') ? 'sv' : 'en');
const DEFAULTS = {
  theme: 'auto',        // 'auto': as the phone is set; 'light'; 'dark' (Max, 2026-11-12)
  language: phoneLang(), // 'sv' or 'en'
  trainStyle: 'toy',    // 'toy': each company's usual train as a toy, bigger than real (the default, Max 2026-11-15); 'real': real size;
                        // 'symbol': never a model, the dot or triangle at every zoom (Max, 2026-11-14)
  toySize: 70,          // a toy is at least this long on the screen, in pixels (Max, 2026-11-12: 70)
  toyZoom: 12,          // toys from this zoom in (further out: dots; Max, 2026-11-15: 12)
  // How big the models are drawn (src/model-size.js; Max, 2026-11-15, debug settings except trueSize):
  modelSize: 1,         // realistic models at zoom 13, times real size (1 to 4); further in the same length on screen
  // Zooming in, models stop shrinking at this, times real size (1 to 6), one for each kind (Max, 2026-11-15: compact
  // ×6, realistic ×2.5).
  toyClose: 6,
  realClose: 2.5,
  trueSize: false,      // "Realistic size": real size at every zoom, the sizes above not used
  // (Removed from Debug 2026-11-29, Max: "Remove from debug settings: train shape, positions arriving, station board,
  // lateness color in filter, page change"; each kept as it was: the drop, 12 trains on a board, Filter's lateness bar,
  // pages sideways; a value a phone saved before is left unread. pageOverTrain went too: read nowhere.)
  // The accent colour: buttons, the chosen train's route (Max, 2026-11-15: a setting, a few curated colours;
  // src/colours.js ACCENTS).
  accent: DEFAULT_ACCENT,
  // (trainCard, 'compact' or 'expanded', was a setting until 2026-11-20, Max: "Remove tågkort setting"; the card
  // always opens compact. A phone's saved value is left unread.)
  // (Removed from Debug 2026-11-30, Max: "Remove debug ... and mark what they are set to now as choices to be kept":
  // a stop with no expected time counts down to its planned time + the lateness now (≈); the way not known dashed
  // straight; no pill behind "More ⌄"; every page counted (src/count.js). A value a phone saved before is left unread.)
  // Disruptions on the map (Max, 2026-11-18): 'all' (problems and rail work, the default: "Alla"), 'problems' (faults
  // and incidents only: "Fel") or 'off'. The menu's list always has them all.
  disruptionsMap: 'all',
  // A white edge round the open train's route (Debug, Max 2026-11-21: option E of the route sketches, off).
  routeEdge: false,
  // Rewind's trails: every moving train a fading line behind it (Max, 2026-11-28: "Add a toggle feature: trails";
  // "Rewind only"; its button in the Rewind bar). Off until switched on there.
  dayTrails: false,
  // How fast a page change and the sheet's glide go (Debug, Max 2026-11-24: "add setting for animation speed. Use current
  // speed as fast, and add a slower at 75%"): 'fast' (as before) or 'calm' (75 % of the speed: 4/3 of the time).
  // src/css/tokens.css :root[data-mspeed]; src/motion.js speed().
  motionSpeed: 'fast',
  // The open train's station names (Debug, Max 2026-11-21: "C, but put all three in a debug setting"): 'contrast' (a
  // pill the other way from the trains' labels: light on the dark map, dark on the light), 'pill' (the trains' own
  // pill, as before) or 'plain' (bold text, no pill).
  routeNames: 'contrast',
  // Where a station's name goes beside its circle (Debug, Max 2026-11-22: "Default 4, but put a debug toggle for all
  // options"): the plain names and the open train's pills each 'auto' (right of the circle; where that is taken, left,
  // above, below), 'right' (right, or left out) or 'above' (above, or left out: as before).
  nameSide: 'auto',
  pillSide: 'auto',
  // Lateness colours colour-blind people can tell apart (Max, 2026-11-21; src/colours.js LATE_SAFE), off.
  colourBlind: false,
  // The train card's stops with every place passed without stopping between them (src/panel.js, src/places-ahead.js;
  // Max, 2026-11-21, sketch C: a switch on the card; moved here 2026-11-22, his wish). Until then kept by itself as
  // localStorage 'allPlaces': read once below.
  allPlaces: false,
  // The shop window (build plan part 6, idea 4): the phone on its side, untouched for 30 s, tours the map by itself
  // (src/shop-window.js). The sun's line (Max's idea 6; src/sun.js): night as a soft shade on the map, the trains'
  // windows lit. Both PAUSED since 2026-11-30 (Max: "Pause and remove from settings"; TODO 94, 95): off, their rows gone,
  // a value saved or in the address left unread (valid below); the code stays.
  shopWindow: false,
  dayNight: false,
  // The scale slider on the map's right edge (Max's idea 10; src/scale-slider.js). Off by default (Max, 2026-11-23: "Put
  // the zoom bar behind an options toggle. Default off"): off, the compass says 3D while flat, + and − with a mouse.
  scaleSlider: false,
  // At most 60 frames a second (Max, 2026-12-02: "2 as a toggle in settings"): on a 120 Hz screen the trains are moved and
  // the page's frame done every other screen frame, about half the work (battery, heat); the map's own moves stay
  // as the screen draws. Off by default.
  cap60: false,
};
// The address name of each setting. Every change takes effect at once, without reloading the page (Max, 2026-11-12):
// whoever shows a setting listens with onSettingChange.
const KEYS = {
  theme: { param: 'theme' },
  language: { param: 'lang' },
  trainStyle: { param: 'train' },
  toySize: { param: 'toysize' },
  toyZoom: { param: 'toyzoom' },
  modelSize: { param: 'realsize' },
  toyClose: { param: 'toyclose' },
  realClose: { param: 'realclose' },
  trueSize: { param: 'truesize' },
  accent: { param: 'accent' },
  disruptionsMap: { param: 'dis' },
  routeEdge: { param: 'routeedge' },
  dayTrails: { param: 'trails' },
  motionSpeed: { param: 'mspeed' },
  routeNames: { param: 'routenames' },
  nameSide: { param: 'nameside' },
  pillSide: { param: 'pillside' },
  colourBlind: { param: 'cb' },
  allPlaces: { param: 'places' },
  shopWindow: { param: 'shop' },
  dayNight: { param: 'daynight' },
  scaleSlider: { param: 'slider' },
  cap60: { param: 'fps60' },
};
const STORE = 'settings';

// The shape's version, saved with it (since 2026-12-04, the review before version 1). None saved: 1. Each setting is
// checked as it is read and stands alone, so a page reads any version's settings it knows; a new kind of value gets a
// new name, not a new meaning for an old one; a page never lowers the version it found.
const V = 1;
let saved = {};
try { saved = JSON.parse(localStorage.getItem(STORE) ?? '{}') ?? {}; } catch { /* storage blocked or broken: defaults */ }
// Only a plain object is settings. Anything else that is JSON (a number, true, a text, a list) is nothing stored, and is
// replaced at the next change, as an empty store would be: on a number, true or a text every change threw at
// saved[key] below, and on a list every change was lost when saved (the review before version 1, TODO 114;
// tools/store-check.mjs).
if (saved === null || typeof saved !== 'object' || Array.isArray(saved)) saved = {};
// (the card's own switch until 2026-11-22: taken over once)
try { if (saved.allPlaces === undefined && localStorage.getItem('allPlaces') === 'true') saved.allPlaces = true; } catch { /* storage blocked */ }
const hash = new URLSearchParams(location.hash.slice(1));
// A number from lo to hi in half steps, or undefined.
const halves = (lo, hi) => v => (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))
  ? Math.max(lo, Math.min(hi, Math.round(Number(v) * 2) / 2)) : undefined);
const valid = {
  theme: v => (['auto', 'light', 'dark'].includes(v) ? v : undefined),
  language: v => (['sv', 'en'].includes(v) ? v : undefined),
  trainStyle: v => (['toy', 'real', 'symbol'].includes(v) ? v : undefined),
  toySize: v => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? Math.max(30, Math.min(150, Number(v))) : undefined),
  toyZoom: v => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? Math.max(8, Math.min(16, Number(v))) : undefined),
  modelSize: halves(1, 4),
  toyClose: halves(1, 6),
  realClose: halves(1, 6),
  trueSize: v => (v === true || v === 'true' || v === '1' ? true : v === false || v === 'false' || v === '0' ? false : undefined),
  accent: v => (typeof v === 'string' && Object.hasOwn(ACCENTS, v) ? v : undefined),
  disruptionsMap: v => (['all', 'problems', 'off'].includes(v) ? v : undefined),
  routeEdge: v => (v === true || v === 'true' || v === '1' ? true : v === false || v === 'false' || v === '0' ? false : undefined),
  dayTrails: v => (v === true || v === 'true' || v === '1' ? true : v === false || v === 'false' || v === '0' ? false : undefined),
  motionSpeed: v => (['fast', 'calm'].includes(v) ? v : undefined),
  routeNames: v => (v === 'contrast' ? v : undefined),   // (fixed since 2026-11-23: Max, 'Remove debug settings'; a value saved before is ignored)
  nameSide: v => (v === 'auto' ? v : undefined),   // (fixed, as routeNames)
  pillSide: v => (v === 'auto' ? v : undefined),   // (fixed, as routeNames)
  colourBlind: v => (v === true || v === 'true' || v === '1' ? true : v === false || v === 'false' || v === '0' ? false : undefined),
  allPlaces: v => (v === true || v === 'true' || v === '1' ? true : v === false || v === 'false' || v === '0' ? false : undefined),
  shopWindow: () => undefined,   // (paused 2026-11-30: always the default, off)
  dayNight: () => undefined,   // (paused, as shopWindow)
  scaleSlider: v => (v === true || v === 'true' || v === '1' ? true : v === false || v === 'false' || v === '0' ? false : undefined),
  cap60: v => (v === true || v === 'true' || v === '1' ? true : v === false || v === 'false' || v === '0' ? false : undefined),
};

export const settings = Object.fromEntries(Object.entries(DEFAULTS).map(([k, d]) =>
  [k, valid[k](hash.get(KEYS[k].param)) ?? valid[k](saved[k]) ?? d]));

// ---- Changes: fn(key) is called after a setting changed ('theme' also when the phone switches while on Auto) ----
const listeners = [];
export const onSettingChange = fn => listeners.push(fn);
const changed = key => { for (const fn of listeners) fn(key); };

// Dark or light now, as chosen (Auto: as the phone is set now). The page's colours follow <html data-theme>.
// KEEP IN STEP with index.html's first script, which says the same before the program has loaded (the start screen's
// colours: the address's theme=, else the stored one, read as `saved` is above, checked as valid.theme does).
const phoneDark = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
export const isDark = () => settings.theme === 'dark' || (settings.theme === 'auto' && Boolean(phoneDark?.matches));
// The page's colours (src/colours.js) as CSS variables on <html>, for the theme, accent and colour-blind mode now.
const showTheme = () => {
  if (typeof document === 'undefined') return;
  const root = document.documentElement, dark = isDark();
  root.dataset.theme = dark ? 'dark' : 'light';
  for (const [k, v] of Object.entries(cssVars(dark, settings.accent, settings.colourBlind))) root.style.setProperty(k, v);
};
showTheme();
phoneDark?.addEventListener('change', () => { if (settings.theme === 'auto') { showTheme(); changed('theme'); } });

// The settings changed from the menu in this visit (their names in the address), and the address without them, the
// rest kept (#replay and the like). Also called when the browser steps to another entry of its history (src/stack.js,
// popstate): the sheet's back guard pushes entries with the address as it is then, so back could land on an older one
// that still had the setting, and a reload there used it over what was chosen since (TODO 68; the code review of
// 2026-11-24). The entry's own state is kept: on the sheet's entry it is the guard's mark ({ sparat: 1 }, src/stack.js
// adopt); it was written over with null, so after a reload the sheet did not know its entry and pushed one more, and
// back then did nothing once before it left (found 2026-12-05).
// A name is taken out only when its value is one of that setting's (valid, above): the train style's name, "train", is
// also a shared link's (#train=531, src/share.js). After one change of the train style a link pasted into the open
// page lost its #train=<number> here, at the link's own popstate, before src/main.js had read it at the hashchange
// that follows: no train opened (the night's second review, 2026-12-05). #train=toy goes as before. No other
// setting's name is one of the page's other names in the address (replay, files, view, debug, meter, map, light).
const dropped = new Set();   // (the settings' keys)
export function cleanAddress() {
  if (!dropped.size) return;
  const now = new URLSearchParams(location.hash.slice(1));   // as it is now (other settings, #replay and the like)
  let had = false;
  for (const key of dropped) {
    const param = KEYS[key].param;
    if (now.has(param) && valid[key](now.get(param)) !== undefined) { now.delete(param); had = true; }
  }
  if (had) try { history.replaceState(history.state, '', `#${now.toString().replace(/%2F/g, '/')}`); } catch { /* (a sandboxed frame) */ }
}

// Change a setting from the menu: remembered, taken out of the address (which would otherwise win next time), and
// announced. Returns true when it changed.
export function setSetting(key, value) {
  const v = valid[key](value);
  if (v === undefined || v === settings[key]) return false;
  settings[key] = v;
  saved[key] = v;
  if (!(saved.v >= V)) saved.v = V;
  try { localStorage.setItem(STORE, JSON.stringify(saved)); } catch { /* not remembered, but used now */ }
  dropped.add(key);
  cleanAddress();
  if (key === 'theme' || key === 'accent' || key === 'routeNames' || key === 'colourBlind') showTheme();
  changed(key);
  return true;
}
