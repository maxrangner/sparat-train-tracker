// The map and how trains are drawn on it.
// Step 1: a dot per train. Step 2: rail lines from two sources, one shown at a time. Step 3: number + minutes off,
// the dot's colour from the minutes off. The dots glide (positions come from trains.js at each frame).
import { Map, Marker, NavigationControl, GeolocateControl, LngLat, Point, setWorkerUrl, addProtocol } from 'maplibre-gl';
import { splitLabel, minutesText } from './tag.js';
import { lateClass } from './lateness.js';
import { modelZoom, modelsAt as modelsAtZoom, symbolOnly, isToy } from './model-zoom.js';
import { settings, isDark } from './settings.js';
import { t, lang } from './i18n.js';
import { progressAlong } from './path.js';
import { drawFlag, hasFlag, isAbroad } from './abroad.js';
import { restyleBase, placeNames } from './map-look.js';
import { reduceMotion } from './motion.js';
import { glide, gliding } from './label-glide.js';
import { tileSource } from './map-tiles.js';
import { isWide, sheetGeometry } from './layout.js';
import { lateSet, tagSet, ACCENTS, DEFAULT_ACCENT, DISRUPTION, MAP, PAGE, STATION_SMALL } from './colours.js';
import stationSizes from './big-stations.json';
import { createScaleSlider } from './scale-slider.js';
import { createSun } from './sun.js';
import { createDotLayer } from './dots-gl.js';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

setWorkerUrl(workerUrl);

// OpenFreeMap: free, no key. Positron is their calm grey style, so the lines and dots stand out; in dark their Dark
// style (Max, 2026-11-12: B, near black, of Dark and Fiord).
// The public page has its own background map instead (public-plan step 5, tools/map-file.mjs): one file of Sweden's
// map pieces (PMTiles, cut out of OpenFreeMap's world file: the same data, so the same look), read piece by piece;
// the same two styles, lettering and icons from public/map/. Chosen by VITE_MAP_URL in a build (npm run build:public)
// or #map=<address of the file> on the dev page; without either, OpenFreeMap as before (dev page, Android dev app).
// Since 2026-12-07 (docs/cloudflare-move.md step 5) the public page reads the same pieces as single tiles from R2:
// VITE_TILES_URL, an address template ending in {z}/{x}/{y}.pbf (src/map-tiles.js); the dev page's #map= still reads
// a local .pmtiles file.
const PMTILES_MAP = (import.meta.env.DEV && new URLSearchParams(location.hash.slice(1)).get('map')) || import.meta.env.VITE_MAP_URL || null;
const TILES_URL = PMTILES_MAP ? null : (import.meta.env.DEV && new URLSearchParams(location.hash.slice(1)).get('tiles')) || import.meta.env.VITE_TILES_URL || null;   // (#tiles=: the dev page, for the comparison)
const OWN_MAP = PMTILES_MAP || TILES_URL;
export const ownMap = Boolean(OWN_MAP);   // (the map credit: OpenFreeMap named only when its tiles are used)
const here = p => new URL(p, location.href).href;
// (PMTiles is loaded only when a pmtiles:// address is asked, the dev page's #map=: the public page, which reads single
// tiles, carries none of it since 2026-12-08, the launch plan's Phase 3.)
let pmProtocol = null;
if (PMTILES_MAP) addProtocol('pmtiles', async (params, abort) => {
  pmProtocol ??= new (await import('pmtiles')).Protocol();
  return pmProtocol.tile(params, abort);
});
// (?v=: a short hash of the two styles, the public page only: a release's new style has a new address; tools/build-public.mjs)
const STYLE_V = import.meta.env.VITE_STYLE_V, MASK_V = import.meta.env.VITE_MASK_V;
const styleUrl = dark => (OWN_MAP ? here(`map/${dark ? 'dark' : 'light'}.json${STYLE_V ? `?v=${STYLE_V}` : ''}`) : `https://tiles.openfreemap.org/styles/${dark ? 'dark' : 'positron'}`);
// Our style files leave the map file, lettering and icons open (MAP_FILE, GLYPHS, SPRITE); filled in here.
const ownStyle = s => {
  if (!OWN_MAP || !s?.sources?.openmaptiles) return s;
  return { ...s, glyphs: here('map/fonts') + '/{fontstack}/{range}.pbf', sprite: here('map/sprites/ofm'),
    sources: { ...s.sources, openmaptiles: tileSource(s.sources.openmaptiles, TILES_URL ? { tiles: TILES_URL } : { pmtiles: here(PMTILES_MAP) }) } };
};
// Our own colours on the map, light and dark. In dark, labels are white with a dark border (Max, 2026-11-12).
// The open train's route is green, the part it has travelled a darker green (Max, 2026-11-13; it was one blue).
// The rails and stations follow the map's look (Max, 2026-11-14: "Paper" light, dark rails with a white edge;
// "Night" dark, rails in warm light; src/map-look.js).
// The route, its travelled part and the "N trains" labels take the accent colour (Settings → Accent colour, Max
// 2026-11-15); lateness and disruption colours come from src/colours.js.
const accentOf = dark => (ACCENTS[settings.accent] ?? ACCENTS[DEFAULT_ACCENT])[dark ? 'dark' : 'light'];
// The travelled part one step further from the accent's own 'done' (Max, 2026-11-24: 'a little bit darker still. Or less
// saturated... just a bit more'): 12 % less light and 25 % less colour, in every accent and both looks.
function deeper(hex) {
  const n = parseInt(hex.slice(1), 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  let h = 0, sat = 0;
  if (d) { sat = d / (1 - Math.abs(2 * l - 1)); h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; if (h < 0) h += 360; }
  const L = l * 0.88, S = sat * 0.75, c = (1 - Math.abs(2 * L - 1)) * S, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = L - c / 2;
  const [R, G, B] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return '#' + [R, G, B].map(v => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('');
}
const colours = dark => ({ ...colourBase(dark), group: accentOf(dark).c, route: accentOf(dark).c, routeDone: deeper(accentOf(dark).done),
  dis: DISRUPTION[dark ? 'dark' : 'light'] });
// Soft (2026-11-15): pale, thin rails (pushed back, so the trains stand out), no white rail edge; rings and names in the
// page's colours (src/colours.js).
const colourBase = dark => (dark
  ? { label: PAGE.dark.label, halo: PAGE.dark.halo, station: PAGE.dark.station, ring: '#8a93a8', ringFill: MAP.dark.land,
      rail: MAP.dark.rail, railEdge: null, railK: 0.9, nameHalo: MAP.dark.land, disEdge: null, disDash: true,   // no dark band under the dashes: the gaps show the map (Max, 2026-11-16, pic 6)
      casing: MAP.dark.land, stopFill: MAP.dark.land }
  : { label: PAGE.light.label, halo: PAGE.light.halo, station: PAGE.light.station, ring: '#a59c8f', ringFill: '#ffffff',
      rail: MAP.light.rail, railEdge: null, railK: 0.9, nameHalo: MAP.light.land, disEdge: null, disDash: true,   // dashed in light too (Max, 2026-11-17: "Make it dashed in both")
      casing: '#ffffff', stopFill: '#ffffff' });
// The route's white edge (Settings → Debug → Route white edge; Max, 2026-11-21, option E).
const ROUTE_EDGE = 'rgba(255, 255, 255, 0.9)';
// The rails' width at each zoom (k: how bold): bolder far out than before, but not a black mass in a big yard close in.
// The bigger stations (tools/station-sizes.mjs); further out than SMALL_UNTIL the others' names are small and grey.
const BIG = new Set(stationSizes.big);
const SMALL_UNTIL = 13;
const railWidth = k => ['interpolate', ['linear'], ['zoom'], 4, 0.5 * k, 7, 0.9 * k, 10, 1.5 * k, 13, Math.min(2.0 * k, 2.8), 16, Math.min(2.6 * k, 3.2)];

// The rail lines: Trafikverket's network, the one the trains follow (public/rail-net.json, 1.7 MB instead of the
// 11 MB data/rail-trv.geojson, not in the page since 2026-11-18), handed over by main.js as railData.trv. The switch to OpenStreetMap's lines or none was
// removed 2026-11-12 (Max: decided, no need for the option).
export const RAIL_SOURCES = {
  trv: { name: 'Trafikverket' },
};

// Only Sweden shows (Max, 2026-11-13: "only Sweden visible", plain like the sea): everything outside Sweden's border
// (OpenStreetMap's, with its territorial waters: public/sweden-mask.json, from tools/sweden-mask.mjs) is painted in
// the base map's own sea colour, over the base map, under our rail lines and trains (trains abroad still show), and
// the base map's names outside Sweden are left out. Panning stays round Sweden.
const SEA = dark => (dark ? 'rgb(27, 27, 29)' : 'rgb(194, 200, 202)');   // OpenFreeMap's water, if its layer isn't found
// Wide east-west: on a wide screen at the furthest zoom (Sweden's height decides it) the map can still be panned
// sideways (Max, 2026-11-15: "you can pan vertically but not horizontally" at the furthest zoom on a PC).
// South to 44° since 2026-11-20 (52° before; Max: a train to the far south, zoomed out, "cuts out part of the route
// because the map wont allow panning that far down"): the limit counts the map behind a phone's card too, so at 52°
// a route's end near Malmö or Köpenhamn stayed behind the card. Measured with Öresundståg 1084 (to Hyllie and
// Köpenhamn) at zoom 5-6: the view stopped at 52° with the route's end at the card's edge.
const MAX_BOUNDS = [[-20, 44], [60, 72]];   // within the mask's own area (tools/sweden-mask.mjs BOX)
// The legs abroad are drawn only within the old limits (Austria, Italy: the card still names them; 2026-11-17).
const ABROAD_BOUNDS = [[-20, 52], [60, 72]];
// The leg abroad's dashes, one step every 100 ms: a dash of 3, a gap of 4 (line widths), moved half a width a step
// (MapLibre can't shift a dash pattern, so the pattern is cut where it has moved to).
const MARCH = [[0, 4, 3], [0.5, 4, 2.5], [1, 4, 2], [1.5, 4, 1.5], [2, 4, 1], [2.5, 4, 0.5], [3, 4, 0],
  [0, 0.5, 3, 3.5], [0, 1, 3, 3], [0, 1.5, 3, 2.5], [0, 2, 3, 2], [0, 2.5, 3, 1.5], [0, 3, 3, 1], [0, 3.5, 3, 0.5]];
const FLAG_CODES = ['NO', 'DK', 'DE', 'AT', 'NL', 'IT', 'PT'];
// The disruption layers' own filters (Settings → Disruptions on the map adds "no rail work" to them; showDisruptions).
const isLine = ['==', ['geometry-type'], 'LineString'], isPoint = ['==', ['geometry-type'], 'Point'];
const DIS_FILTER = {
  'disruption-lines': ['all', isLine, ['!=', ['get', 'work'], 1]],
  'disruption-works': ['all', isLine, ['==', ['get', 'work'], 1]],
  'disruption-rings': ['all', isPoint, ['!', ['has', 'badge']]],
  'disruption-icons': ['all', isPoint, ['has', 'badge']],
};
// A disruption's icon for the map: a round badge in the map's stop colour with ⚠ (a problem) or a cone (rail work) in
// the level's colour, 2 px per screen pixel (the icons' shapes as src/icons.js warning / cone).
const DIS_SHAPES = { warn: ['M12 4 21 19.5H3z', 'M12 10v4.2M12 16.8v.3'], cone: ['M10.2 4h3.6l4.4 15H5.8z', 'M8.5 9.5h7M7.4 14h9.2M3.5 19.5h17'] };
function drawDisIcon(kind, colour, fill) {
  const size = 52, c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.beginPath(); g.arc(size / 2, size / 2, size / 2 - 2, 0, 2 * Math.PI);
  g.fillStyle = fill; g.fill(); g.lineWidth = 3; g.strokeStyle = colour; g.stroke();
  g.save(); g.translate(size / 2 - 15, size / 2 - 16); g.scale(1.25, 1.25);
  g.strokeStyle = colour; g.lineWidth = 2.2; g.lineCap = 'round'; g.lineJoin = 'round';
  for (const d of DIS_SHAPES[kind]) g.stroke(new Path2D(d));
  g.restore();
  return g.getImageData(0, 0, size, size);
}
const MASK_URL = new URL(`sweden-mask.json${MASK_V ? `?v=${MASK_V}` : ''}`, location.href).href;   // (beside the page: / here, /dev/ on the test site)
// The ranges of Outfit letters in public/glyphs/ (tools/glyphs.mjs GLYPH_RANGES).
const GLYPH_RANGES = new Set(['0-255', '8192-8447', '8704-8959']);
// The zoom's limits (Max, 2026-11-13: the zoom slider shows the absolute minimum and maximum): furthest out, all of
// Sweden on the screen (worked out for the screen's size); closest in, 19 (a street; the map's tiles end at 14 and
// are only enlarged after that, the default limit 22 was empty enlargement).
const SWEDEN_BOUNDS = [[10.9, 55.2], [24.2, 69.1]];
const MAX_ZOOM = 19;
let swedenShape = null;   // Sweden, roughly (about 1 km), for the names
let maskFailed = false;
// (every request for these files has a time limit, 60 s: a stalled download never ended and was never asked again; 2026-12-08)
const maskReady = fetch(MASK_URL, { signal: AbortSignal.timeout(60000) }).then(r => r.json())
  .then((g) => { swedenShape = g.features.find(f => f.properties.kind === 'sweden')?.geometry ?? null; })
  .catch((e) => { maskFailed = true; console.warn(`only Sweden: ${e.message} (run node tools/sweden-mask.mjs)`); });
// Is a place in Sweden: inside its shape (swedenShape, its waters too) or within NEAR_SWEDEN_M of its outline (the
// shape is about 1 km rough: Haparanda, Strömstad and the like lie that close to the border)? The shape not there (not
// loaded yet, or its file failed): Sweden's box. For My location (below).
const NEAR_SWEDEN_M = 3000;
function inSweden(lon, lat) {
  if (!swedenShape) return lon >= SWEDEN_BOUNDS[0][0] && lon <= SWEDEN_BOUNDS[1][0] && lat >= SWEDEN_BOUNDS[0][1] && lat <= SWEDEN_BOUNDS[1][1];
  const polys = swedenShape.type === 'Polygon' ? [swedenShape.coordinates] : swedenShape.coordinates;
  const inRing = (ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  if (polys.some(rings => inRing(rings[0]) && !rings.slice(1).some(inRing))) return true;
  // (near its outline: metres on a flat map round the place, the nearest point of each piece of the outline)
  const kx = 111195 * Math.cos(lat * Math.PI / 180), ky = 111195;
  for (const rings of polys) for (const ring of rings) for (let i = 1; i < ring.length; i++) {
    const ax = (ring[i - 1][0] - lon) * kx, ay = (ring[i - 1][1] - lat) * ky, bx = (ring[i][0] - lon) * kx, by = (ring[i][1] - lat) * ky;
    const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy, f = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
    if (Math.hypot(ax + dx * f, ay + dy * f) <= NEAR_SWEDEN_M) return true;
  }
  return false;
}
// The start screen (index.html) stays until the first view shows only Sweden, or at most this long.
const FIRST_VIEW_MAX_MS = 8000;

// The fastest a drawn train moves, in metres a second (250 km/h): for how often the dots are refreshed (trainsEvery).
const FASTEST_MS = 70;
// The longest between two refreshes of the dots while the live map's zoom changes (trainsEvery).
const ZOOMING_MS = 100;
// The 3D code is fetched this long after the first view (load3d), so it doesn't hold up the trains' first showing.
const LOAD_3D_AFTER_MS = 3000;
// Trains closer than this on the screen (pixels) share one label close in ("3 trains").
const GROUP_PX = 40;
// Far out, the map groups labels of trains closer than this (smaller than close in: a label there is one short line,
// and trains whose labels fit are better shown one by one; measured 2026-11-15, see docs/look-1115/notes/notes.md).
const LABEL_GROUP_PX = 22;

// A train further out (with Settings → Trains → Symbol, at every zoom) is a triangle pointing the way it goes, or
// (Settings → Debug → Train symbol, Max 2026-11-13) a circle, in the same colours. Drawn once per colour, white-edged, sharp on a phone's screen (4 pixels per screen pixel).
const dotColours = dark => lateSet(dark, settings.colourBlind);
// The arrow's shape in a 64 x 64 picture, pointing up (north); middle (32, 32). Max, 2026-11-15, from four sketches
// ("Change to A, but put a toggle under debug to toggle to C"): 'triangle' wider than before (base 44, was 34: hard
// to read), 'dart' (Settings → Debug → Train symbol → Dart) wide with a notch at the back.
// Since 2026-11-15 (the Soft look, Max: "Drops") the default is 'drop': a circle on the train's place with a point
// showing the way it goes. Each shape is an SVG path (the map's pictures and the selected train's marker use the same).
// The drop's circle is centred in the picture (the picture turns round its middle), r 16, its point 27 ahead.
// (Debug's 'triangle' and 'dart' went with the setting, 2026-11-29: in git.)
const ARROWS = { drop: 'M32 5L44.88 22.52A16 16 0 1 1 19.12 22.52Z' };
const arrow = () => ARROWS.drop;   // (the only one since 2026-11-29: Debug's Train symbol removed, Max)
// The symbol's size on the map: the drop a little bigger far out, so all of Sweden reads at a glance (Max's note).
// (as the map's own symbol layer had it: linear between these zooms, held beyond; src/dots-gl.js draws it since 2026-12-02)
const SYMBOL_SIZE = [[4, 1.0], [7, 1.2], [10, 1.5], [13, 1.7]];
const symbolSize = (z) => {
  if (z <= SYMBOL_SIZE[0][0]) return SYMBOL_SIZE[0][1];
  for (let i = 1; i < SYMBOL_SIZE.length; i++) {
    const [z1, b] = SYMBOL_SIZE[i], [z0, a] = SYMBOL_SIZE[i - 1];
    if (z <= z1) return a + (b - a) * (z - z0) / (z1 - z0);
  }
  return SYMBOL_SIZE.at(-1)[1];
};
// The pill behind a name of the open train's stations (Max, 2026-11-15: white name pills): a rounded box in the card's
// colour with a thin edge, stretched round the text (icon-text-fit). 'pill-contrast' (Max, 2026-11-21: option C): the
// other way from the trains' labels, no edge (Settings → Debug → Route station names).
function addPill(map, dark) {
  const P = PAGE[dark ? 'dark' : 'light'];
  for (const [id, fill, edge] of [['pill', P.card, dark ? 'rgba(255,255,255,0.12)' : 'rgba(60,45,30,0.16)'], ['pill-contrast', P.pillBg, null]]) {
    const c = document.createElement('canvas');
    c.width = 48; c.height = 32;
    const g = c.getContext('2d');
    g.beginPath(); g.roundRect(1.5, 1.5, 45, 29, 14);
    g.fillStyle = fill; g.fill();
    if (edge) { g.lineWidth = 1.5; g.strokeStyle = edge; g.stroke(); }
    if (map.hasImage(id)) map.removeImage(id);
    map.addImage(id, g.getImageData(0, 0, 48, 32), { pixelRatio: 2, stretchX: [[16, 32]], stretchY: [[15, 17]], content: [14, 6, 34, 26] });
  }
}
// The drops' pictures, one per lateness (64 × 64, drawn 16 px at size 1): src/dots-gl.js draws them.
function dropPictures(dark) {
  const out = {};
  for (const [name, colour] of Object.entries(dotColours(dark))) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const shape = new Path2D(arrow());
    const drop = true;
    g.lineJoin = 'round';
    g.lineWidth = drop ? 7 : 8;
    g.strokeStyle = '#ffffff';
    if (drop) { g.shadowColor = 'rgba(40, 30, 20, 0.35)'; g.shadowBlur = 5; g.shadowOffsetY = 2; }   // a soft shadow, drawn once
    g.stroke(shape);
    g.shadowColor = 'transparent';
    g.fillStyle = colour;
    g.fill(shape);
    out[name] = c;
  }
  return out;
}

// A drop's opacity (src/dots-gl.js): grey trains faded; none while models show (modelsAt the camera's zoom) or for the
// selected train (its marker). With Settings → Trains → Symbol there are no models: the drops show at every zoom.
// Switched by the camera's zoom, not in the expression: the map works a zoom step out per tile, at the tile's own zoom,
// and a tilted view loads closer tiles at a higher zoom, so near the bottom of the screen the drops vanished while the
// camera was still too far out for models (Max, 2026-11-15, pic 9-10 and #view=11.14/59.3328/17.9924/0/70).

// The view as text, zoom/lat/lon[/bearing[/tilt]], the way the map library wrote it into the address (#view=...):
// lat/lon as precise as the zoom needs.
const viewText = map => {
  const z = Math.round(map.getZoom() * 100) / 100;
  const m = 10 ** Math.ceil((z * Math.LN2 + Math.log(512 / 360 / 0.5)) / Math.LN10);
  const c = map.getCenter(), b = Math.round(map.getBearing() * 10) / 10, p = Math.round(map.getPitch());
  const parts = [z, Math.round(c.lat * m) / m, Math.round(c.lng * m) / m];
  if (b || p) parts.push(b);
  if (p) parts.push(p);
  return parts.join('/');
};
// Text like that back to a camera, or null when it isn't one.
const readView = text => {
  const [zoom, lat, lon, bearing = 0, pitch = 0] = String(text ?? '').split('/').map(Number);
  if (![zoom, lat, lon, bearing, pitch].every(Number.isFinite)) return null;
  // (a latitude past ±90 stopped the page before it started: "Invalid LngLat"; zoom and tilt kept to what the map
  // takes; the review before version 1, 2026-12-04)
  if (Math.abs(lat) > 90 || Math.abs(lon) > 360) return null;
  return { zoom: Math.min(Math.max(zoom, 0), MAX_ZOOM), center: [lon, lat], bearing, pitch: Math.min(Math.max(pitch, 0), 70) };
};
// Where the map opens (Max, 2026-11-18: the view is no longer shown in the address): a link's #view=..., else all of
// Sweden zoomed out. The last place is not remembered any more (Max, 2026-11-18: "change it back ... It should start
// with Sweden zoomed out like before"); a place an older version saved is forgotten.
// The #view is then taken out of the address, the rest (#replay=... and the like) kept, and the history entry's own
// state: on the sheet's entry it is the back guard's mark ({ sparat: 1 }, src/stack.js adopt), which was written over
// with null here as in src/settings.js cleanAddress, so after this reload the sheet did not know its entry and pushed
// one more (2026-12-05; a link's address put into the tab with the page open, a page of the sheet opened, a reload:
// tools/view-check.mjs).
const VIEW_STORE = 'view';   // (the key the older version used)
const startView = () => {
  const now = new URLSearchParams(location.hash.slice(1));
  const linked = readView(now.get('view'));
  if (now.has('view')) {
    now.delete('view');
    const rest = now.toString().replace(/%2F/g, '/');
    history.replaceState(history.state, '', `${location.pathname}${location.search}${rest ? `#${rest}` : ''}`);
  }
  try { localStorage.removeItem(VIEW_STORE); } catch { /* storage blocked: nothing kept anyway */ }
  return linked ?? { center: [16.5, 62.5], zoom: 4.3 };   // the middle of Sweden
};

const empty = () => ({ type: 'FeatureCollection', features: [] });
// Our layers on top of the base map, bottom to top. A settings change (toys, zoom, language) takes them away and
// adds them again; light/dark swaps the base map and then adds them again (Max, 2026-11-12: no reloading).
const OUR_LAYERS = ['sun', 'sweden-mask', 'rail-edge', 'rail-trv', 'path-edge', 'path-slide-edge', 'path-unknown', 'path-casing', 'path-slide-casing', 'path-line', 'path-slide-line', 'path-abroad', 'disruption-edge', 'disruption-lines', 'disruption-works', 'disruption-rings', 'disruption-icons','station-dots', 'path-stops', 'path-slide-stops', 'path-abroad-end', 'train-glow', 'train-dots',
  'trains-3d', 'train-labels', 'station-names', 'route-names', 'day-trail-edge', 'day-trail'];

// getTrains3d() -> the trains to draw as 3D models (see trains-3d.js).
// railData: { [rail source id]: () => Promise<GeoJSON> } for rail lines that don't come from a url.
// onStationTap(sig): a station was tapped (and no train). onGroupTap([{ id, label, company }]): a "3 trains" label.
// sunTime(): the moment the sun's line shows (src/sun.js); nightOf(lon, lat): is it night there at the moment shown
// (the 3D trains' lit windows).
export function createMap(container, { onTrainTap, onStationTap, onGroupTap, onDisruptionTap, onMapTap, getTrains3d, alongTrack = null, railData = {},
  sunTime = () => Date.now(), onStyleWait = () => {} } = {}) {
  let dark = isDark();   // the base map now showing
  let selected = null;   // the tapped train's id
  let layer3d = null;    // the 3D trains layer now on the map (its models' outlines, for taps)
  let mapDraws = 0;      // the map's drawings so far (drawCounts)
  // The 3D code (three.js, about 146 kB of the page's 526 kB packed; 2026-11-19) comes on its own: 3 s after the
  // first view, or at once when the view is near the models' zoom (load3d, below). Until it is here, close in shows
  // the trains as Symbol mode does (Max, 2026-11-19: "Yes, add the small pause").
  let createTrainLayer = null, loading3d = null;
  const modelsAt = zoom => Boolean(layer3d) && modelsAtZoom(zoom);
  function load3d() {
    if (!getTrains3d || loading3d) return;
    loading3d = import('./trains-3d.js').then((m) => {
      createTrainLayer = m.createTrainLayer;
      // Our layers on the map (not a base map swap under way, which adds this one with the others): add it now.
      if (map.getLayer('trains-3d') || !map.getLayer('train-labels')) return;
      add3d();
      switched = null;
      dotsHeld = null;
      switchModels();
      map.triggerRepaint();
    }).catch((e) => { loading3d = null; console.warn('3D trains:', e.message); });   // tried again at the next zoom
  }
  // The trains on their own canvas over the map (src/trains-3d.js, Max's weaker phone, 2026-12-01): only where the map
  // draws nothing over them, so the picture is the same: every layer above the trains' is hidden or outside its zooms
  // (close in the trains' labels and the stations' names are the page's own elements). #light=off in the address: never
  // (the same page with the trains drawn into the map as before, to compare; src/meter.js).
  let lightOff = new URLSearchParams(location.hash.slice(1)).get('light') === 'off';
  // (tools/light-check.mjs: the same moment drawn both ways; the dev page only)
  if (import.meta.env.DEV) window.__light = (on) => { lightOff = !on; map.triggerRepaint(); };
  // (after: the layer whose own canvas it is; the other trains' layer between them draws nothing at the same zoom)
  function lightNow(after = 'trains-3d') {
    if (lightOff) return false;
    const order = map.getLayersOrder(), z = map.getZoom();
    for (let i = order.indexOf(after) + 1; i > 0 && i < order.length; i++) {
      if (order[i] === 'trains-3d' || order[i] === 'train-dots') continue;
      const l = map.getLayer(order[i]);
      // (a layer of ours whose source holds nothing draws nothing: the open train's station names with no train open)
      if (l?.source && data[l.source] && !data[l.source].features?.length && !data[l.source].geometry) continue;
      if (l && !(l.isHidden ? l.isHidden(z) : l.visibility === 'none')) return false;
    }
    return true;
  }
  // The trains' drops further out, drawn by the page into the map (src/dots-gl.js; Max's phones, 2026-12-02: Rewind ×60
  // far out ran 8-9 and 14-16 frames a second, most of it the map taking the moved dots in through its worker). The same
  // layer object is added again after a base map swap.
  let drops = {};
  const dotLayer = createDotLayer({ pictures: () => drops, hidden: id => id === selected, off: () => modelsAt(map.getZoom()),
    light: () => lightNow('train-dots'), onLost: () => map.triggerRepaint(), size: symbolSize,
    // Rewind's trails: as the map's own trails layers had them (line-width by zoom; their lateness's colour now)
    tailColour: k => dotColours(dark)[k] ?? dotColours(dark).unknown,
    tailWidth: z => (z <= 5 ? 2.5 : z <= 10 ? 2.5 + (z - 5) / 5 : z <= 14 ? 3.5 + 1.5 * (z - 10) / 4 : 5),
    // Rewind's picked train's line: as the map's layers had it (a soft edge under the line in the accent, as the live
    // train's route line)
    trailLook: () => ({ edge: dark ? '#0b1220' : '#ffffff', edgeOpacity: 0.55, edgeWidth: 8, colour: accentOf(dark).c, width: 4.5 }) });
  function add3d() {
    if (!getTrains3d || !createTrainLayer) return;
    layer3d = createTrainLayer({ getTrains: getTrains3d, along: alongTrack, light: lightNow, onLost: () => map.triggerRepaint(),
      selection: () => (selected ? { id: selected, colour: dotColours(dark)[selStale ? 'unknown' : selLate] ?? dotColours(dark).unknown, faded: selStale } : null) });
    map.addLayer(layer3d, map.getLayer('train-labels') ? 'train-labels' : undefined);   // under the labels, as always
  }
  let shownRail = null;  // the rail lines shown (a key of RAIL_SOURCES)
  let pathProgress = 0;   // how far along the shown path the train is (setPathProgress)
  let pathMetres = 0;     // the shown path's length
  // The path's colours now: the line by its line progress, its stops by their share of the way (f).
  // While a stretch of the route slides to its new place (setPath with a slide; Max, 2026-11-19: "Can it be
  // animated?"), the line leaves it out (see-through from slideGap.a to .b, in line progress) and path-slide draws it.
  let slideGap = null;
  // The stretches whose way is not known (setUnknown; TODO 77, Max's pick 2026-11-28: "E, with C as a debug toggle"):
  // [{ a, b }] in line progress; the line is left out from a (src/route-overlay.js: the last place known passed) to b,
  // and path-unknown draws a dashed line there instead.
  let unknownGaps = [];
  const CLEAR = 'rgba(0,0,0,0)';
  // A line-gradient: colourAt(x) for x in 0..1, changing only at the cuts.
  // (a cut where the colour stays is left out: the casing's and edge's ramps then stay the same as the train moves on, and
  // the map is not asked to make them again ten times a second; 2026-12-02)
  const rampOf = (colourAt, cuts) => {
    const e = ['step', ['line-progress'], colourAt(-1)];
    let last = -Infinity, was = e[2];
    for (const x of cuts.filter(x => x > 0 && x < 1).sort((m, n) => m - n)) if (x > last) { const c = colourAt(x); if (c !== was) { e.push(x, c); was = c; } last = x; }
    return e.length > 3 ? e : ['step', ['line-progress'], colourAt(-1), 2, colourAt(-1)];
  };
  let sliding = null;   // the slide in progress (setPath), with t0 (its first frame's time) and the line in full
  // The route's colours as they stand now (the train's progress, a slide's gap).
  function paintPath() {
    if (!isReady || !map.getLayer('path-line')) return;
    const c = pathColours();
    map.setPaintProperty('path-line', 'line-gradient', c.line);
    map.setPaintProperty('path-casing', 'line-gradient', c.casing);
    if (map.getLayer('path-edge')) map.setPaintProperty('path-edge', 'line-gradient', c.edge);
    map.setPaintProperty('path-slide-line', 'line-gradient', c.slide);
    map.setPaintProperty('path-stops', 'circle-stroke-color', c.stops);
    map.setPaintProperty('path-slide-stops', 'circle-stroke-color', c.stops);
  }
  // One frame of a slide: the stretch eased from its old place towards the new (slow, faster, slow), its dots with
  // it; at the end the line whole again.
  function stepSlide(now) {
    const sl = sliding;
    if (!sl || !isReady) return;
    if (sl.t0 === null) sl.t0 = now;
    const u = Math.min(1, (now - sl.t0) / sl.ms);
    const e = u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2;
    const mix = (p, q) => [p[0] + (q[0] - p[0]) * e, p[1] + (q[1] - p[1]) * e];
    if (u >= 1) {
      sliding = null;
      slideGap = null;
      data.path = sl.full;
      data['path-slide'] = empty();
      map.getSource('path').setData(data.path);
      map.getSource('path-slide').setData(data['path-slide']);
      paintPath();
      return;
    }
    data['path-slide'] = { type: 'FeatureCollection', features: [
      { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: sl.from.map((p, k) => mix(p, sl.to[k])) } },
      ...sl.dots.map((d, k) => ({ type: 'Feature', properties: { f: sl.dotF[k] }, geometry: { type: 'Point', coordinates: mix(d.from, d.to) } }))] };
    map.getSource('path-slide').setData(data['path-slide']);
  }
  // The last stop passed (its f): the stops' colours by it rather than by the train's progress itself, the same colours,
  // changed only when a stop is passed (each change made the map lay the route out again; 2026-12-02).
  const stopsPassed = () => {
    let t = -1;
    for (const src of [data.path, data['path-slide']]) for (const f of src?.features ?? []) {
      const x = f.properties?.f;
      if (typeof x === 'number' && x <= pathProgress && x > t) t = x;
    }
    return t;
  };
  const pathColours = () => {
    const C = colours(dark), g = slideGap;
    const gaps = unknownGaps.filter(u => u.b > u.a);
    // (x below 0 is the ramp's first colour: a gap from the line's very start covers it too; Codex, 2026-11-28)
    const inGap = x => (g && x >= g.a && x < g.b) || gaps.some(u => Math.max(x, 0) >= u.a && x < u.b);
    const cuts = [pathProgress, ...(g ? [g.a, g.b] : []), ...gaps.flatMap(u => [u.a, u.b])];
    // The sliding stretch's own colours: its line progress runs 0..1 over a..b of the route's.
    const p = g && g.b > g.a ? (pathProgress - g.a) / (g.b - g.a) : 0;
    return { line: rampOf(x => (inGap(x) ? CLEAR : x < pathProgress ? C.routeDone : C.route), cuts),
      casing: rampOf(x => (inGap(x) ? CLEAR : C.casing), cuts),
      edge: rampOf(x => (inGap(x) ? CLEAR : ROUTE_EDGE), cuts),
      slide: rampOf(x => (x < p ? C.routeDone : C.route), [p]),
      stops: ['case', ['<=', ['get', 'f'], stopsPassed()], C.routeDone, C.route] };
  };
  const map = new Map({
    container,
    style: styleUrl(dark),
    transformStyle: (_, next) => ownStyle(next),   // also for each later setStyle (light ↔ dark)
    ...startView(),         // a link's #view, else where the map was left last, else the middle of Sweden
    maxBounds: MAX_BOUNDS,
    maxZoom: MAX_ZOOM,
    maxPitch: 70,
    // The map credits are in Help (the ? button at the top, index.html); see main.js for the public version.
    attributionControl: false,
    // Labels appear and go at once. Their 0.3 s fade kept the map drawing after every refresh of the dots: 27 frames
    // a second over all of Sweden with nothing moving on screen (measured 2026-11-15; Max: "Optimization is KEY").
    fadeDuration: 0,
    // Our labels' letters in Outfit (round 4): cut by tools/glyphs.mjs into public/glyphs/; a range not cut there
    // (letters Outfit hasn't) comes from the base map's Noto Sans (OpenFreeMap's, or ours in public/map/fonts/).
    // The base map's own names stay Noto Sans.
    transformRequest: (url, type) => {
      if (type !== 'Glyphs') return undefined;
      const m = /\/fonts\/([^/]+)\/(\d+-\d+)\.pbf/.exec(url);
      const stack = m && decodeURIComponent(m[1]);
      if (!stack?.startsWith('Outfit')) return undefined;
      if (GLYPH_RANGES.has(m[2])) return { url: new URL(`glyphs/${stack.replace(/ /g, '-')}/${m[2]}.pbf`, location.href).href };
      return { url: url.replace(m[1], encodeURIComponent(stack.endsWith('Bold') ? 'Noto Sans Bold' : 'Noto Sans Regular')) };
    },
  });
  // The look file failing at the start (a patchy line): the map never started, and the start screen went after 8 s on an
  // empty map that said "live", until a reload (the review before version 1, 2026-12-04). Asked again 5 s after each
  // failure until it is in; the start screen stays meanwhile and says so (onStyleWait; the first view: shown).
  let styleIn = false, styleAgain = null;
  map.once('styledata', () => { styleIn = true; });
  map.on('error', (e) => {
    if (styleIn || e?.sourceId || styleAgain) return;   // (a source's tile: the library asks again itself)
    // (the failed one dropped first: with transformStyle the library waits for the old look to load before it takes a
    // new one, for ever when it failed; MapLibre 6.16 _updateStyle)
    styleAgain = setTimeout(() => {
      styleAgain = null;
      if (styleIn) return;
      map.setStyle(null, { diff: false, transformStyle: null });
      map.setStyle(styleUrl(dark), { diff: false });
    }, 5000);
  });
  // Zoom buttons and a compass: tap the compass to turn north up and the view flat again; it leans with the tilt.
  map.addControl(new NavigationControl({ visualizePitch: true }), 'bottom-right');   // Max, 2026-11-15: bottom right
  // + and − only with a mouse (src/css/map.css, the Soft look 2026-11-15). Without the scale slider (Settings → Zoom slider,
  // off by default: Max, 2026-11-23) the compass button is always there (Max, 2026-11-20: "when view is at default
  // position it should say "3d" and tilt the camera so the 3d trains show"): flat and north up it says "3D" and a tap
  // tilts the view to TILT_3D (zoom and place kept); turned or tilted it is the compass (a tap: flat, north up). With
  // the slider (its top third tilts the view) the compass shows only while the map is turned or tilted, and + / − go.
  const TILT_3D = 60;
  const mouse = typeof matchMedia === 'function' ? matchMedia('(hover: hover) and (pointer: fine)') : null;
  const showPointer = () => map.getContainer().classList.toggle('touch', !mouse?.matches);
  showPointer();
  mouse?.addEventListener('change', showPointer);
  const compass = map.getContainer().querySelector('.maplibregl-ctrl-compass');
  compass?.append(Object.assign(document.createElement('span'), { className: 'ctrl-3d', textContent: '3D', ariaHidden: 'true' }));
  const isTurned = () => Math.abs(map.getBearing()) > 0.5 || map.getPitch() > 0.5;
  const nameCompass = () => {
    const name = t(isTurned() ? 'viewFlat' : 'view3d');
    if (compass && compass.title !== name) { compass.title = name; compass.setAttribute('aria-label', name); }
  };
  // Flat: our tap (tilt), before MapLibre's own (which would only make it flat and north up again).
  compass?.addEventListener('click', (e) => {
    if (isTurned()) return;
    e.stopImmediatePropagation();
    map.easeTo({ pitch: TILT_3D, duration: reduceMotion() ? 0 : 700 });
  }, true);
  const showTurned = () => {
    const turned = isTurned();
    if (turned !== map.getContainer().classList.contains('turned')) { map.getContainer().classList.toggle('turned', turned); nameCompass(); }
  };
  showTurned();
  nameCompass();
  map.on('rotate', showTurned);
  map.on('pitch', showTurned);

  // My location (Max, 2026-11-13), under + and −: a tap flies the map to where this phone or computer is and shows
  // a blue dot there; it stops following a train. Browsers give the place only on a secure address (https, or the
  // computer itself), so over the home wifi (http://192.168.x.x) the button is grey, and a tap on it says why.
  const geolocate = new GeolocateControl({ positionOptions: { enableHighAccuracy: true }, fitBoundsOptions: { maxZoom: 14 } });
  map.addControl(geolocate, 'bottom-right');
  const geoBox = geolocate._container;   // the control's own box (its button is inside)
  geoBox?.addEventListener('click', () => { if (following) stopFollowing(true, 'away'); }, true);
  const note = document.createElement('div');
  note.className = 'map-note card';
  note.hidden = true;
  map.getContainer().appendChild(note);
  // My location's own notes sit beside its button, where the eye is after the tap (Max, 2026-12-05: "notification popup
  // should be by the button. Now its possible to miss since it s just randomly on the top of the page"): a second note
  // in the buttons' corner, so it moves with them when the sheet does. Other notes (Rewind's) stay at the top.
  const geoNote = document.createElement('div');
  geoNote.className = 'map-note card at-button';
  geoNote.hidden = true;
  geoBox?.parentElement?.appendChild(geoNote);
  let noteTimer = null;
  function showNote(text, atButton = false) {
    const el = atButton && geoBox?.parentElement ? geoNote : note;
    (el === note ? geoNote : note).hidden = true;
    if (el === geoNote) {
      // (its middle at the button's middle, its right edge 10 px left of the button)
      geoNote.style.top = `${geoBox.offsetTop + geoBox.offsetHeight / 2}px`;
      geoNote.style.right = `${geoBox.parentElement.clientWidth - geoBox.offsetLeft + 10}px`;
    }
    el.textContent = text;
    el.hidden = false;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { el.hidden = true; }, 5000);
  }
  // Not on a secure address: the button greyed (round 4: a plain grey icon, not MapLibre's red slash), a tap explains.
  if (!window.isSecureContext) map.getContainer().classList.add('geo-off');
  // Location refused for this page, or switched off for it in the browser (the browser's answer 1, "permission denied"):
  // a note says so (the review before version 1, r3-3; Max, 2026-12-05). The control switches its button off then, for
  // as long as the page is open: a tap on the dead button says it again, and its name is that sentence, not "Show my
  // location".
  let geoRefused = false;
  // (.geo-refused: the tap reaches the box, as .geo-off's does, src/css/map.css; the look is the control's own)
  const refused = () => { geoRefused = true; map.getContainer().classList.add('geo-refused'); relabelControls(); };
  geoBox?.addEventListener('pointerdown', () => { if (!window.isSecureContext) showNote(t('noLocation'), true); else if (geoRefused) showNote(t('locationOff'), true); }, true);
  geolocate.on('error', (e) => {
    if (!window.isSecureContext) showNote(t('noLocation'), true);
    else if (e?.code === 1) { refused(); showNote(t('locationOff'), true); }
    relabelControls(); here = null;
  });
  // (refused before the page opened: the control asks the browser as it starts and switches its button off without a
  // word; asked here the same way, so the first tap says why)
  if (window.isSecureContext) navigator.permissions?.query({ name: 'geolocation' }).then((p) => { if (p.state === 'denied') refused(); }).catch(() => {});
  // Outside Sweden: a note, and the map stays where it is (r3-3; Max, 2026-12-05). The map flew there: everything
  // outside Sweden is painted as the sea, so the screen was one flat colour with a blue dot, and a phone has no quick way
  // back (case A: Helsinki, Copenhagen); a place outside the map's limits (MAX_BOUNDS; case B: New York) did nothing and
  // said nothing: the control tells of it with 'outofmaxbounds' instead. The control moves the camera itself before it
  // tells of the place ('geolocate' comes after its flight has begun, or with reduced motion after the jump is made;
  // maplibre-gl 6.16.0 geolocate_control.ts _onSuccess), so its own camera step is the one held back.
  const flyToPlace = geolocate._updateCamera;
  if (typeof flyToPlace === 'function') geolocate._updateCamera = (position) => { if (inSweden(position.coords.longitude, position.coords.latitude)) flyToPlace(position); };
  geolocate.on('outofmaxbounds', () => showNote(t('outsideSweden'), true));
  // Where this phone is while My location is on (Home's "Near you", src/home.js): never stored or sent.
  let here = null;
  const locationListeners = [];
  geolocate.on('geolocate', (e) => {
    if (!inSweden(e.coords.longitude, e.coords.latitude)) showNote(t('outsideSweden'), true);
    here = { lon: e.coords.longitude, lat: e.coords.latitude, at: Date.now() };
    for (const fn of locationListeners) fn({ ...here, accuracy: e.coords.accuracy ?? 0 });
  });
  // The button's words in the page's language (again after a change of language: relabel).
  function relabelControls() {
    const b = geoBox?.querySelector('button');
    if (!b) return;
    const text = !window.isSecureContext ? t('noLocation') : geoRefused ? t('locationOff') : t('myLocation');
    b.title = text;
    b.setAttribute('aria-label', text);
  }

  // Furthest out: all of Sweden on the screen (again when the screen changes size, e.g. a phone turned).
  function setZoomLimits() {
    const cam = map.cameraForBounds(SWEDEN_BOUNDS, { padding: 20, bearing: 0 });
    if (cam && Number.isFinite(cam.zoom)) map.setMinZoom(Math.max(0, Math.min(MAX_ZOOM - 1, cam.zoom)));
  }
  // (The zoom slider was removed 2026-11-15, Max: "Remove the zoom bar".)
  map.on('resize', setZoomLimits);
  setZoomLimits();

  // The scale slider (Max's idea 10, 2026-11-22: "the whole bar with the thumb drag"; src/scale-slider.js): on the
  // right edge above the sheet, Sweden – Town – Trackside; it zooms round the middle of the free map above the sheet
  // (a followed train is held there by the camera hook below, so it stays in place); its top third tilts the view.
  const slider = createScaleSlider(map, {
    around: () => { const f = following?.focus ?? defaultFocus(); return [f.x, f.y]; },
    label: key => t(`scale_${key}`),
    reduce: reduceMotion,
  });
  map.getContainer().appendChild(slider.el);
  // Settings → Zoom slider (off by default): the slider and its look of the map's buttons (src/css/map.css .slider-on)
  const sliderShow = () => { slider.el.hidden = !settings.scaleSlider; map.getContainer().classList.toggle('slider-on', Boolean(settings.scaleSlider)); };
  sliderShow();

  // The sun's line (Max's idea 6; src/sun.js): night as a soft shade over Sweden, under the cover outside Sweden (so
  // the sea and the neighbours stay plain, as everything outside Sweden does) and the rails. sunTime(): the moment
  // shown (the page's clock, or The day's moment).
  const sun = createSun(map, { time: () => sunTime(), on: () => settings.dayNight, dark: () => dark });

  if (import.meta.env.DEV) window.__map = map;   // lets tools/shot.mjs find and tap a train; not in a build
  // (the tools ask the map for 'train-dots' or 'train-triangles' as before: the dev page answers those from the page's
  // drops, src/dots-gl.js dotsIn, the same as taps use; the dev page only)
  if (import.meta.env.DEV) {
    window.__dots = dotLayer;   // (the tools: what the drops hold, features(), and what is sent, set)
    // (tools/day-check.mjs asks the map's 'day-trail' source for the picked train's line: answered from the layer)
    const source = map.getSource.bind(map);
    map.getSource = (id) => (id === 'day-tails' ? (dotLayer.tails().length ? { serialize: () => ({ data: { type: 'FeatureCollection', features: dotLayer.tails() } }) } : undefined)
      : id !== 'day-trail' ? source(id) : { serialize: () => ({ data: trailNow?.length
        ? { type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: trailNow } } : empty() }) });
    const ask = map.queryRenderedFeatures.bind(map), ours = ['train-dots', 'train-triangles'];
    map.queryRenderedFeatures = (a, b) => {
      const geo = Array.isArray(a) || (a && typeof a.x === 'number') ? a : undefined, opts = (geo === undefined ? a : b) ?? {};
      const layers = opts.layers ?? [];
      if (!layers.some(l => ours.includes(l))) return ask(a, b);
      const rest = layers.filter(l => !ours.includes(l));
      const box = geo === undefined ? undefined : Array.isArray(geo) && Array.isArray(geo[0]) ? geo : [[(geo.x ?? geo[0]), (geo.y ?? geo[1])], [(geo.x ?? geo[0]), (geo.y ?? geo[1])]];
      const mine = dotLayer.dotsIn(box).map(f => ({ ...f, layer: { id: 'train-dots' }, source: 'trains' }));
      return rest.length ? [...mine, ...(geo === undefined ? ask({ ...opts, layers: rest }) : ask(geo, { ...opts, layers: rest }))] : mine;
    };
  }

  // What our sources show, kept so it can be put back after the base map is swapped (light/dark).
  const data = { path: empty(), 'path-slide': empty(), unknown: empty(), abroad: empty(), stations: empty(), disruptions: empty(), 'route-names': empty(), 'train-groups': empty() };
  let routeSigs = [];   // the open train's stations (setRouteStations): their names in pills
  let abroadNames = [];   // the open train's ends abroad (setAbroad): their names in pills too
  let marchTimer = null, marchStep = 0;   // the leg abroad's dashes marching (setAbroad)

  function addSources() {
    const add = (id, extra = {}) => { if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: data[id] ?? empty(), ...extra }); };
    add('sweden-mask', { data: MASK_URL });
    for (const id of Object.keys(RAIL_SOURCES)) add(`rail-${id}`);
    add('path', { lineMetrics: true });   // line progress: the travelled part's colour (pathColours)
    add('path-slide', { lineMetrics: true });   // a stretch of it sliding to its new place (setPath)
    add('unknown');   // the open train's stretches whose way is not known (setUnknown)
    add('abroad');   // the open train's leg abroad and its flag (setAbroad)
    add('stations');
    // (the trains' drops are no map source since 2026-12-02: src/dots-gl.js)
    dotsHeld = null;
    // The far-out labels: the same trains, those close together on the screen grouped by the map into one "N trains"
    // label (Max, 2026-11-15: far out only some labels showed where trains were close; close in they were grouped).
    // The open train is left out (its own marker has its label).
    // Grouped from zoom 16 down, as since 2026-11-15; its tiles stop at 12 like the dots' (closer in, zoom 12's groups
    // are enlarged). MapLibre warns about that pair in the source's options ("The maxzoom value "12" is expected to be
    // greater than the clusterMaxZoom value "16"", TODO 13), so the 16 is given just after: the same groups, no warning.
    if (!map.getSource('train-groups')) {
      add('train-groups', { cluster: true, clusterRadius: LABEL_GROUP_PX, maxzoom: 12 });
      map.getSource('train-groups').setClusterOptions({ cluster: true, clusterMaxZoom: 16 });
    }
    add('disruptions');
    add('route-names');
  }
  // The open train's stations: names in pills (route-names), left out of the plain names (station-names), first stop
  // and last placed first where they collide.
  function routeNames() {
    const at = new globalThis.Map(routeSigs.map((sig, i) => [sig, i === 0 || i === routeSigs.length - 1 ? 0 : 1]));
    data['route-names'] = { type: 'FeatureCollection', features: data.stations.features.filter(f => at.has(f.properties.sig))
      .map(f => ({ ...f, properties: { ...f.properties, rank: at.get(f.properties.sig) } })).concat(abroadNames) };
    if (!isReady) return;
    map.getSource('route-names')?.setData(data['route-names']);
    if (map.getLayer('station-names')) map.setFilter('station-names', routeSigs.length ? ['!', ['in', ['get', 'sig'], ['literal', routeSigs]]] : null);
  }

  // Settings → Disruptions on the map (2026-11-18): all, problems only (rail work left out), or none.
  function showDisruptions() {
    const mode = settings.disruptionsMap;
    for (const [id, base] of Object.entries(DIS_FILTER)) {
      if (!map.getLayer(id)) continue;
      map.setLayoutProperty(id, 'visibility', mode === 'off' ? 'none' : 'visible');
      map.setFilter(id, mode === 'problems' ? ['all', base, ['!=', ['get', 'work'], 1]] : base);
    }
  }
  // Our layers, with the colours, model zoom and language as they are now.
  function addLayers() {
    const C = colours(dark), MODEL_ZOOM = modelZoom(), T = tagSet(dark, settings.colourBlind);
    // Outside Sweden, the sea's colour: over the base map's land, roads and borders, under its names after them, so
    // a Swedish name at the coast isn't cut (the names outside Sweden are left out, below). The dark map draws roads
    // and borders after some names, so the place is after its last layer that isn't names.
    let sea = SEA(dark);
    try { const c = map.getPaintProperty('water', 'fill-color'); if (typeof c === 'string') sea = c; } catch { /* no water layer */ }
    const base = map.getStyle().layers.filter(l => !OUR_LAYERS.includes(l.id));
    const firstName = base[base.findLastIndex(l => l.type !== 'symbol') + 1]?.id;
    map.addLayer({ id: 'sweden-mask', type: 'fill', source: 'sweden-mask', filter: ['==', ['get', 'kind'], 'mask'],
      paint: { 'fill-color': sea, 'fill-antialias': false } }, firstName);
    sun.add('sweden-mask');   // (the night's shade: under the cover, so only Sweden darkens)
    namesOnlyInSweden();
    // Rail lines first, so they sit under the trains. In the light look a white edge under them (the Paper look).
    if (C.railEdge) {
      map.addLayer({ id: 'rail-edge', type: 'line', source: 'rail-trv',
        layout: { visibility: shownRail === 'trv' ? 'visible' : 'none', 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': C.railEdge, 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0, 8, 2.6, 10, 3.6, 13, 4.6, 16, 5.4] } });
    }
    for (const id of Object.keys(RAIL_SOURCES)) {
      map.addLayer({
        id: `rail-${id}`,
        type: 'line',
        source: `rail-${id}`,
        layout: { visibility: id === shownRail ? 'visible' : 'none', 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': C.rail,
          'line-width': railWidth(C.railK),
        },
      });
    }

    // The open train's whole path (setPath), start to finish: green ahead of the train, darker green behind it (Max,
    // 2026-11-13; the travelled part was once grey, which in the dark look was the rail lines' grey, so it looked
    // missing). Its stops: path-stops, below.
    // The casing is a gradient too (one colour), so the sliding stretch's gap shows through it.
    // About twice as wide since 2026-11-21 (Max, option d B: the route was hard to see among the trains; it was 5 → 11
    // and 3 → 7). Settings → Debug → Route white edge (option E): a white edge under the casing.
    const casingWidth = ['interpolate', ['linear'], ['zoom'], 5, 9, 14, 20], lineWidth = ['interpolate', ['linear'], ['zoom'], 5, 6, 14, 13];
    if (settings.routeEdge) {
      const edgeWidth = ['interpolate', ['linear'], ['zoom'], 5, 13, 14, 25];
      map.addLayer({ id: 'path-edge', type: 'line', source: 'path', filter: ['==', ['geometry-type'], 'LineString'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-gradient': pathColours().edge, 'line-width': edgeWidth } });
      map.addLayer({ id: 'path-slide-edge', type: 'line', source: 'path-slide', filter: ['==', ['geometry-type'], 'LineString'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': ROUTE_EDGE, 'line-width': edgeWidth } });
    }
    // A stretch whose way is not known (setUnknown): dashed, as wide as the line, in the colour ahead, under the line
    // where they cross (the look in Max's pick, 2026-11-28).
    map.addLayer({ id: 'path-unknown', type: 'line', source: 'unknown',
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: { 'line-color': C.route, 'line-width': lineWidth, 'line-dasharray': [1.4, 1.6] } });
    map.addLayer({ id: 'path-casing', type: 'line', source: 'path', filter: ['==', ['geometry-type'], 'LineString'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-gradient': pathColours().casing, 'line-width': casingWidth } });
    // The sliding stretch (setPath): its casing under both lines, so no dark notch where it meets the route.
    map.addLayer({ id: 'path-slide-casing', type: 'line', source: 'path-slide', filter: ['==', ['geometry-type'], 'LineString'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': C.casing, 'line-width': casingWidth } });
    map.addLayer({ id: 'path-line', type: 'line', source: 'path', filter: ['==', ['geometry-type'], 'LineString'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-gradient': pathColours().line, 'line-width': lineWidth } });
    map.addLayer({ id: 'path-slide-line', type: 'line', source: 'path-slide', filter: ['==', ['geometry-type'], 'LineString'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-gradient': pathColours().slide, 'line-width': lineWidth } });
    // The leg abroad (setAbroad; Max, 2026-11-18: "dashed is good"): from the path's Swedish end to the foreign
    // station, in the route's colour, the dashes marching the way the train goes (MARCH).
    map.addLayer({ id: 'path-abroad', type: 'line', source: 'abroad', filter: ['==', ['geometry-type'], 'LineString'],
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: { 'line-color': C.route, 'line-opacity': 0.85, 'line-dasharray': MARCH[marchStep],
        'line-width': ['interpolate', ['linear'], ['zoom'], 5, 2.5, 14, 6] } });
    // Disruptions (setDisruptions; Max, 2026-11-14: in the menu and on the map): the stretch where it is, along our
    // tracks, coloured by Trafikverket's level (1-2 yellow, 3 orange, 4 red: its "green" level 1 is still a
    // disruption with a message for travellers). Over the rails and the open train's route, under the stations and
    // the trains. The line only, no dot (Max, 2026-11-15, "B, line only"); a ring round the station for a disruption
    // at one station, which has no line (src/disruptions.js geojson).
    const disColour = ['step', ['get', 'level'], C.dis[0], 3, C.dis[1], 4, C.dis[2]];
    // The stretch is dashed (the gaps show the map: no dark band under it since 2026-11-16, Max's pic 6); in light
    // too since 2026-11-17 (Max: "Make it dashed in both"; it was solid there, which looked like a change).
    map.addLayer({ id: 'disruption-edge', type: 'line', source: 'disruptions', filter: ['==', ['geometry-type'], 'LineString'],
      layout: { 'line-cap': 'round', 'line-join': 'round', visibility: C.disEdge ? 'visible' : 'none' },
      paint: { 'line-color': C.disEdge ?? '#000000', 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 5, 8, 8, 14, 13] } });
    map.addLayer({ id: 'disruption-lines', type: 'line', source: 'disruptions', filter: DIS_FILTER['disruption-lines'],
      layout: { 'line-cap': C.disDash ? 'butt' : 'round', 'line-join': 'round' },
      paint: { 'line-color': disColour, 'line-opacity': C.disDash ? 1 : 0.75, 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 3, 8, 5, 14, 9],
        ...(C.disDash ? { 'line-dasharray': [1.6, 1] } : {}) } });
    // Rail work (Max's pick B for the map, 2026-11-18): the level's colour too, but a thin dotted line, and a thinner
    // ring; each one's icon (a cone, or ⚠ for a problem) at its middle or its station.
    map.addLayer({ id: 'disruption-works', type: 'line', source: 'disruptions', filter: DIS_FILTER['disruption-works'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': disColour, 'line-dasharray': [0.1, 2.2], 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 2.5, 8, 3.5, 14, 6] } });
    map.addLayer({ id: 'disruption-rings', type: 'circle', source: 'disruptions', filter: DIS_FILTER['disruption-rings'],
      paint: { 'circle-opacity': 0, 'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 6, 10, 11, 14, 15],
        'circle-stroke-color': disColour, 'circle-stroke-width': ['case', ['==', ['get', 'work'], 1], 2, 3.5] } });
    for (const kind of ['warn', 'cone']) C.dis.forEach((colour, i) => {
      const id = `dis-${kind}-${i + 1}`, img = drawDisIcon(kind, colour, C.stopFill);
      if (map.hasImage(id)) map.updateImage(id, img); else map.addImage(id, img, { pixelRatio: 2 });
    });
    map.addLayer({ id: 'disruption-icons', type: 'symbol', source: 'disruptions', filter: DIS_FILTER['disruption-icons'],
      layout: { 'icon-image': ['concat', ['case', ['==', ['get', 'work'], 1], 'dis-cone-', 'dis-warn-'], ['to-string', ['step', ['get', 'level'], 1, 3, 2, 4, 3]]],
        'icon-anchor': 'bottom', 'icon-offset': [0, -2], 'icon-allow-overlap': true, 'icon-ignore-placement': true,
        'icon-size': ['interpolate', ['linear'], ['zoom'], 4, 0.6, 9, 0.85, 14, 1] } });
    showDisruptions();
    // Passenger stations (setStations): a small ring from zoom 9, the name from zoom 11, under the trains.
    map.addLayer({
      id: 'station-dots',
      type: 'circle',
      source: 'stations',
      minzoom: 9,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 2.5, 14, 6],
        'circle-color': C.ringFill,
        'circle-stroke-color': C.ring,
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 9, 1, 14, 2],
      },
    });
    // (The stations' names are added last, on top of everything: below.)

    // The open train's stops: a white circle with a ring in the path's colour (Max, 2026-11-13, like a map app's
    // line), above the stations' own grey rings, which hid them; a little larger than those.
    // (A stop dot on a sliding stretch is hidden here and slides along with it: path-slide-stops.)
    const stopPaint = () => ({ 'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 3, 14, 7], 'circle-color': C.stopFill,
      'circle-stroke-color': pathColours().stops,
      'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 5, 1.5, 14, 3] });
    map.addLayer({ id: 'path-stops', type: 'circle', source: 'path', filter: ['all', ['==', ['geometry-type'], 'Point'], ['!=', ['get', 'hide'], 1]],
      paint: stopPaint() });
    map.addLayer({ id: 'path-slide-stops', type: 'circle', source: 'path-slide', filter: ['==', ['geometry-type'], 'Point'],
      paint: stopPaint() });
    // The foreign end: its round flag in a ring of the route's colour (src/abroad.js drawFlag).
    for (const code of [...FLAG_CODES, 'none']) {
      const img = drawFlag(code, 56, C.route), id = `flag-${code}`;
      if (map.hasImage(id)) map.updateImage(id, img); else map.addImage(id, img, { pixelRatio: 2 });
    }
    map.addLayer({ id: 'path-abroad-end', type: 'symbol', source: 'abroad', filter: ['==', ['geometry-type'], 'Point'],
      layout: { 'icon-image': ['get', 'flag'], 'icon-allow-overlap': true, 'icon-ignore-placement': true,
        'icon-size': ['interpolate', ['linear'], ['zoom'], 4, 0.7, 10, 1] } });

    // (At night only the 3D trains' windows glow (src/train-kit.js); the dots' warm glow went, Max 2026-11-23: "Night
    // time should only glow the windows, not the drop".)
    // The trains' drops: drawn by the page (src/dots-gl.js), in their lateness colour, turned to the train's bearing; a
    // grey train's faded, the selected train's left out (its marker), none where models show (a tap still finds them).
    drops = dropPictures(dark);
    dotLayer.setPictures();
    map.addLayer(dotLayer);
    add3d();   // (once the 3D code is here: load3d)
    // Labels further out: one per train, and the map leaves out labels that would overlap.
    map.addLayer({
      id: 'train-labels',
      type: 'symbol',
      source: 'train-groups',
      minzoom: 6,
      // Hidden while models show, by the camera's zoom (switchModels), not by a maxzoom (that goes by each tile's zoom).
      layout: {
        visibility: labelsOnPage() || pastPage() ? 'none' : 'visible',   // (Rewind: the page's, placePastLabels)
        // Written like the bubbles close in (round 4, Max 2026-11-15: "Fix"): "2311 +1 min", the minutes in their
        // lateness colour (the tags' text colour, readable on the halo); a group "3 trains", in the accent.
        'text-field': ['case', ['has', 'point_count'], ['format', ['concat', ['to-string', ['get', 'point_count']], t('nTrains')], {}],
          ['format', ['get', 'num'], {}, ['case', ['==', ['get', 'mins'], ''], '', ' '], {},
            ['get', 'mins'], { 'text-color': ['match', ['get', 'late'], 'ontime', T.ontime[1], 'some', T.some[1], 'late', T.late[1], T.unknown[1]] },
            ['get', 'rest'], {}]],
        'text-font': ['Outfit Bold'],
        'text-size': 11,
        // Overlapping labels are left out (where models show, the labels are page elements: placeNearLabels).
        'text-overlap': 'never',
        // Under the train; where that is taken (a station's name, another label), above it or to a side, rather than
        // left out (Max, 2026-11-15: labels lost near Älvsjö).
        // (since 2026-11-30 one side only, under the train, and of two that collide the lower train number always wins: each
        // label looked again for a free side at every refresh and the map left out whichever collided, so labels jumped
        // round their trains and came and went; Rewind's measured, then Max: live too, his answer B)
        'text-variable-anchor': ['top'],
        'symbol-sort-key': ['to-number', ['get', 'num'], 0],
        'text-radial-offset': 1.0,
      },
      paint: { 'text-color': ['case', ['has', 'point_count'], C.group, C.label], 'text-halo-color': C.halo, 'text-halo-width': 1.5,
        'text-opacity': ['case', ['==', ['get', 'stale'], true], 0.45, 1] },
    });
    // (Rewind's labels further out, the page's own, in the same colours: placePastLabels)
    for (const [k, v] of [['--past-label', C.label], ['--past-group', C.group], ['--past-halo', C.halo]]) pastBox.style.setProperty(k, v);

    // Close in, where the models show, the labels are page elements placed every frame (placeNearLabels, below).

    // The stations' names, last so they lie on top of everything (Max, 2026-11-13: "a bit bigger and always on top
    // of other labels"): over the trains, their labels and the base map's names. The top layer is also placed first,
    // so where labels collide a station's name is kept and the other label is left out. (The selected train's label
    // is above the map itself, so it stays on top.)
    // From the zoom where the trains' labels are page elements (placeNearLabels) the names are page elements too,
    // above those labels; this layer draws them further out.
    // Up to SMALL_UNTIL the smaller stations' names are small and grey (Max, 2026-11-21, option c C), placed after the
    // bigger ones'.
    const small = ['==', ['get', 'small'], 1];
    // Beside or above the circle: Settings → Debug → Station names / Route station names: place (nameSide, pillSide).
    const sideLayout = (side, off, up) => (side === 'above' ? { 'text-anchor': 'bottom', 'text-offset': [0, -up] }
      : side === 'right' ? { 'text-anchor': 'left', 'text-offset': [off, 0], 'text-justify': 'left' }
        : { 'text-variable-anchor': ['left', 'right', 'bottom', 'top'], 'text-radial-offset': off, 'text-justify': 'auto' });
    map.addLayer({
      id: 'station-names',
      type: 'symbol',
      source: 'stations',
      minzoom: 11,
      layout: {
        visibility: namesOnPage() ? 'none' : 'visible',   // page elements from there (switchModels)
        'text-field': ['get', 'name'],
        'text-font': ['Outfit Medium'],
        'text-size': ['step', ['zoom'], ['case', small, 11.5, 14], SMALL_UNTIL, 14],
        ...sideLayout(settings.nameSide, 0.8, 1.1),
        'text-optional': true,
        'symbol-sort-key': ['get', 'small'],
      },
      paint: { 'text-color': ['step', ['zoom'], ['case', small, STATION_SMALL[dark ? 'dark' : 'light'], C.station], SMALL_UNTIL, C.station],
        'text-halo-color': C.nameHalo, 'text-halo-width': 1.5 },
    });
    // The open train's stations: their names in pills, at every zoom up to where names are page elements (there the
    // page's names get the pill: placeStationNames).
    // Their look: Settings → Debug → Route station names (Max, 2026-11-21): a contrast pill (the default), the trains'
    // own pill, or bold text with a halo and no pill.
    addPill(map, dark);
    const rn = settings.routeNames, P = PAGE[dark ? 'dark' : 'light'];
    map.addLayer({
      id: 'route-names',
      type: 'symbol',
      source: 'route-names',
      layout: {
        visibility: namesOnPage() ? 'none' : 'visible',
        'text-field': ['get', 'name'],
        'text-font': [rn === 'plain' ? 'Outfit Bold' : 'Outfit SemiBold'],
        'text-size': rn === 'plain' ? 14 : 13,
        ...sideLayout(settings.pillSide, rn === 'plain' ? 0.8 : 1.2, 1.25),
        ...(rn === 'plain' ? {} : { 'icon-image': rn === 'contrast' ? 'pill-contrast' : 'pill', 'icon-text-fit': 'both', 'icon-text-fit-padding': [2, 7, 2, 7] }),
        'symbol-sort-key': ['get', 'rank'],
        'text-padding': 3,
      },
      paint: rn === 'plain' ? { 'text-color': C.label, 'text-halo-color': C.halo, 'text-halo-width': 2 }
        : { 'text-color': rn === 'contrast' ? P.pillInk : C.station },
    });
    routeNames();

    applySelectionFilters();
    relabelControls();
  }

  // The base map's names (towns, seas, roads) only inside Sweden: each of its label layers also asks "within Sweden".
  let namesFiltered = false;
  function namesOnlyInSweden() {
    if (!swedenShape) return;
    namesFiltered = true;
    for (const l of map.getStyle().layers) {
      if (l.type !== 'symbol' || OUR_LAYERS.includes(l.id)) continue;
      const f = map.getFilter(l.id);
      if (JSON.stringify(f ?? null).includes('"within"')) continue;   // done already (our layers added again)
      map.setFilter(l.id, f ? ['all', f, ['within', swedenShape]] : ['within', swedenShape]);
    }
  }
  maskReady.then(() => { if (isReady) namesOnlyInSweden(); });

  // The id of the model under screen point pt (or null): each drawn model's ground outline projected to the screen,
  // a margin of 8 px round it, and its roof's height taken into account by also testing a bit above it.
  // A train bent along its track is tested car by car (one straight box missed the last car on a curve: 13-14 px
  // off with a box 10.6 px to each side, measured 2026-11-13).
  function modelAt(pt) {
    const R = Math.PI / 180, M = 111195;
    let best = null, bestD = Infinity;
    for (const [id, o] of layer3d?.outlines() ?? []) {
      const kx = Math.cos(o.lat * R), half = o.length / 2;
      const end = s => map.project([o.lon + s * half * Math.sin(o.bearing * R) / (M * kx), o.lat + s * half * Math.cos(o.bearing * R) / M]);
      const a = end(-1), b = end(1), c = map.project([o.lon, o.lat]);
      const side = map.project([o.lon + (o.width / 2) * Math.cos(o.bearing * R) / (M * kx), o.lat - (o.width / 2) * Math.sin(o.bearing * R) / M]);
      const halfW = Math.hypot(side.x - c.x, side.y - c.y) + 8;
      const pieces = o.cars ? o.cars.map(([lon0, lat0, lon1, lat1]) => [map.project([lon0, lat0]), map.project([lon1, lat1])]) : [[a, b]];
      // Tested at the ground and lifted by about a model's height (in a tilted view the model stands up).
      for (const lift of [0, halfW * 1.5]) {
        let d = Infinity;   // to the nearest piece's middle line
        for (const [p, q] of pieces) {
          const vx = q.x - p.x, vy = q.y - p.y, L2 = vx * vx + vy * vy || 1;
          const px = pt.x - p.x, py = pt.y + lift - p.y;
          const f = Math.max(0, Math.min(1, (px * vx + py * vy) / L2));
          d = Math.min(d, Math.hypot(px - vx * f, py - vy * f));
        }
        const extra = Math.hypot(pt.x - c.x, pt.y + lift - c.y) / 1e4;   // equal hits: the nearer middle wins
        if (d <= halfW && d + extra < bestD) { bestD = d + extra; best = id; }
        if (map.getPitch() < 5) break;
      }
    }
    return best;
  }

  function removeLayers() {
    for (const id of OUR_LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  }

  // Where models show and where the stations' names are page elements, by the camera's zoom for the whole screen.
  // (from zoom 11 since 2026-12-02, Max: "1": the map's own names lay over the drops from 11 to the models' zoom, so the
  // map was drawn for every moving train there; the page's names already served from 11 with the toys)
  const namesOnPage = () => map.getZoom() >= 11;
  // Where the trains' labels are the page's bubbles (placeNearLabels), the map's own labels are hidden. Until
  // 2026-11-18 that went by modelsAt, which is never true in Symbol mode, so from zoom 13 a symbol train showed both
  // (Codex's beta review point 9; Max: "1a", the bubble only).
  const labelsOnPage = () => map.getZoom() >= modelZoom();
  let switched = null;
  function switchModels() {
    if (!isReady) return;
    const now = `${modelsAt(map.getZoom())}|${namesOnPage()}|${labelsOnPage()}`;
    if (now === switched) return;
    switched = now;
    // (the labels' groups were held back while the labels were the page's or the models showed: sent again once the map
    // rests, also where no train moves meanwhile; the code review of 2026-12-01: zoomed out from close in, a quiet
    // place kept the labels where they were before)
    groupsStale = true;
    if (!map.getLayer('train-labels')) return;
    applySelectionFilters();
    map.setLayoutProperty('train-labels', 'visibility', labelsOnPage() || pastPage() ? 'none' : 'visible');
    for (const id of ['station-names', 'route-names']) map.setLayoutProperty(id, 'visibility', namesOnPage() ? 'none' : 'visible');
  }

  // The selected train's own dot and label are drawn by its marker, so the layers leave it out.
  function applySelectionFilters() {
    const id = selected ?? '';
    const models = modelsAt(map.getZoom());
    map.triggerRepaint();   // (the drops: src/dots-gl.js reads the selected train and the models' zoom as it draws)
    if (map.getLayer('train-glow')) map.setPaintProperty('train-glow', 'circle-opacity', models ? 0 : ['case', ['get', 'stale'], 0.15, dark ? 0.5 : 0.6]);
    map.setFilter('train-labels', ['!=', ['get', 'id'], id]);
  }

  const ready = new Promise(resolve => map.on('load', () => {
    restyleBase(map, dark);
    placeNames(map, lang() === 'sv');
    addSources();
    addLayers();
    map.on('zoom', switchModels);   // drops, far-out labels and names switch with the camera's zoom (switchModels)

    // Tapping a train: on its label, anywhere on its model (close in), or near its dot (a generous area, since dots
    // are small on a phone). The nearest wins.
    map.on('click', (e) => {
      if (onMapTap?.(e) === true) return;   // the tap was used up (it closed the menu: src/main.js)
      // Close in, a station's name is drawn on top of everything, so a tap on it opens the station.
      // A station abroad is shown but not tappable (Max, 2026-11-18): Trafikverket has no trains stopping there, so its
      // board would be empty; the tap goes on to whatever else is there.
      const named = onStationTap && stationNameAt(e.point);
      if (named && !isAbroad(named)) {
        popSign(map.queryRenderedFeatures({ layers: ['station-dots'], filter: ['==', ['get', 'sig'], named] })[0]);
        return onStationTap(named);
      }
      // Close in, a label: a "3 trains" label lists exactly the trains it was drawn for (the open train is in no
      // group); a train's own label opens it.
      const near = nearLabelAt(e.point);
      if (near && near.ids.length > 1 && onGroupTap) return onGroupTap(near.ids.map(id => nearProps.get(id)).filter(Boolean));
      if (near) return onTrainTap?.(near.ids[0]);
      const past = pastLabelAt(e.point);   // (Rewind's labels further out: the page's own)
      if (past && past.ids.length > 1 && onGroupTap) return onGroupTap(past.ids.map(id => nearProps.get(id)).filter(Boolean));
      if (past) return onTrainTap?.(past.ids[0]);
      const dist = f => { const p = map.project(f.geometry.coordinates); return Math.hypot(p.x - e.point.x, p.y - e.point.y); };
      // A train's label further out (Max, 2026-11-12: "it should be the entire train model, and the label").
      const lp = 3;
      const label = map.queryRenderedFeatures([[e.point.x - lp, e.point.y - lp], [e.point.x + lp, e.point.y + lp]],
        { layers: ['train-labels'] }).find(f => f.properties.id || f.properties.cluster_id !== undefined);
      if (label?.properties.cluster_id !== undefined && onGroupTap) {
        map.getSource('train-groups').getClusterLeaves(label.properties.cluster_id, 200, 0)
          .then(leaves => onGroupTap(leaves.map(f => nearProps.get(f.properties.id)).filter(Boolean))).catch(() => {});
        return;
      }
      if (label) return onTrainTap?.(label.properties.id);
      // Close in: anywhere on a model (its outline on the screen, with a little margin), nearest to its middle line.
      const onModel = modelsAt(map.getZoom()) ? modelAt(e.point) : null;
      if (onModel) return tapTrain(onModel, e.point);
      const pad = isToy() && map.getZoom() >= modelZoom() ? Math.max(12, settings.toySize / 2) : 12;
      const hits = dotLayer.dotsIn([[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]]);
      const nearest = hits.reduce((best, f) => (!best || dist(f) < dist(best) ? f : best), null);
      // No train there: a station?
      if (!nearest && onStationTap && map.getZoom() >= 9) {
        const sp = 14;
        const st = map.queryRenderedFeatures([[e.point.x - sp, e.point.y - sp], [e.point.x + sp, e.point.y + sp]], { layers: ['station-dots', 'station-names'] })
          .filter(f => !isAbroad(f.properties.sig, { country: f.properties.country || undefined }))   // (abroad: not tappable)
          .reduce((best, f) => (!best || dist(f) < dist(best) ? f : best), null);
        if (st) { popSign(st); return onStationTap(st.properties.sig); }
      }
      // No train or station there: a disruption's ring or stretch?
      if (!nearest && onDisruptionTap) {
        const dp = 12;
        const dis = map.queryRenderedFeatures([[e.point.x - dp, e.point.y - dp], [e.point.x + dp, e.point.y + dp]], { layers: ['disruption-icons', 'disruption-rings', 'disruption-lines', 'disruption-works'] });
        const hit = dis.find(f => f.layer.id === 'disruption-icons') ?? dis.find(f => f.layer.id === 'disruption-rings') ?? dis[0];
        if (hit) { if (hit.layer.id === 'disruption-icons') popSign(hit); return onDisruptionTap(hit.properties.id); }
      }
      if (nearest) return tapTrain(nearest.properties.id, e.point);
      onTrainTap?.(null, e.point);
    });
    // A tapped disruption sign or station answers: a copy of it over it grows to 130% and back (src/css/map.css .sign-pop;
    // Max's pick 8, 2026-11-20). A page element riding on the map (a Marker), so the map itself doesn't draw again;
    // drawn as the map draws them (disruption-icons, station-dots: the same sizes at this zoom).
    const atZoom = (stops) => { const z = map.getZoom(); let i = 0; while (i < stops.length - 2 && z > stops[i + 1][0]) i++;
      const [z0, a] = stops[i], [z1, b] = stops[i + 1]; return a + (b - a) * Math.min(1, Math.max(0, (z - z0) / (z1 - z0))); };
    function popSign(f) {
      if (!f || reduceMotion()) return;
      const C = colours(dark);
      let el, anchor = 'center', offset = [0, 0];
      if (f.layer.id === 'disruption-icons') {
        const p = f.properties, img = drawDisIcon(p.work === 1 ? 'cone' : 'warn', C.dis[p.level >= 4 ? 2 : p.level >= 3 ? 1 : 0], C.stopFill);
        el = document.createElement('canvas');
        el.width = img.width; el.height = img.height;
        el.getContext('2d').putImageData(img, 0, 0);
        const k = atZoom([[4, 0.6], [9, 0.85], [14, 1]]);
        el.style.width = el.style.height = `${img.width / 2 * k}px`;
        anchor = 'bottom'; offset = [0, -2 * k];
      } else {
        const r = atZoom([[9, 2.5], [14, 6]]), w = atZoom([[9, 1], [14, 2]]);
        el = document.createElement('div');
        Object.assign(el.style, { width: `${2 * r}px`, height: `${2 * r}px`, borderRadius: '50%', background: C.ringFill, border: `${w}px solid ${C.ring}` });
      }
      const wrap = document.createElement('div');
      wrap.className = 'sign-pop';
      wrap.append(el);
      const m = new Marker({ element: wrap, anchor, offset }).setLngLat(f.geometry.coordinates).addTo(map);
      setTimeout(() => m.remove(), 360);
    }
    // A train shown inside a "N trains" group opens the group's list, not the train (Max, 2026-11-18: "Should only show
    // the menu for choosing all n number of trains"); a train on its own opens. pt: where the tap was.
    function tapTrain(id, pt) {
      if (!onGroupTap) return onTrainTap?.(id);
      groupOf(id, pt).then(g => (g ? onGroupTap(g) : onTrainTap?.(id))).catch(() => onTrainTap?.(id));
    }
    // The group a train is shown in now: close in, the page's "3 trains" bubbles (nearEls); further out, the map's
    // grouped labels (train-groups), those near the tap asked for their trains. null: on its own.
    async function groupOf(id, pt) {
      for (const n of nearEls.values()) {
        if (n.ids.length > 1 && n.ids.includes(id)) return n.ids.map(i => nearProps.get(i)).filter(Boolean);
      }
      // (the page's labels further out, live too since 2026-12-02: a drop in a "3 trains" label lists the group; the
      // review of 2026-12-02)
      for (const n of pastEls.values()) {
        if (n.ids?.length > 1 && n.ids.includes(id)) return n.ids.map(i => nearProps.get(i)).filter(Boolean);
      }
      if (!map.getLayer('train-labels') || map.getLayoutProperty('train-labels', 'visibility') === 'none') return null;
      const r = LABEL_GROUP_PX * 3;
      const groups = map.queryRenderedFeatures([[pt.x - r, pt.y - r], [pt.x + r, pt.y + r]], { layers: ['train-labels'] })
        .filter(f => f.properties.cluster_id !== undefined);
      const src = map.getSource('train-groups');
      for (const g of groups) {
        const leaves = await src.getClusterLeaves(g.properties.cluster_id, 200, 0);
        if (leaves.some(l => l.properties.id === id)) return leaves.map(l => nearProps.get(l.properties.id)).filter(Boolean);
      }
      return null;
    }
    // Arrow keys (Max, 2026-11-12): up and down always tilt the view; left and right turn it while a train is
    // followed (otherwise they move the map, as the map's own keys do). Not while typing or in Help, Settings or the
    // menu. Caught before the map's own key handling, which would move the map and end the following.
    // Not with the focus in the sheet either (the review before version 1, r3-5: after a click on a row or a button in
    // a card, arrow down tilted the map instead of scrolling the list; the cards and lists live in #sheet).
    // That is for up and down only (the night's second review, 2026-12-05): left and right scroll nothing there, and
    // after a click on a card's Follow button the focus stays on it, so they no longer turned the followed train's
    // view. Where a person types, and in Help, Settings and the menu, all four are left alone as before.
    document.addEventListener('keydown', (e) => {
      if (!e.key.startsWith('Arrow') || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.target?.closest?.('input, textarea, select, #help, #settings-page, #menu, .scale, #day')) return;   // (the scale slider and The day's ribbon use their own)
      const vertical = e.key === 'ArrowUp' || e.key === 'ArrowDown';
      if (vertical && e.target?.closest?.('#sheet')) return;
      if (!vertical && !following) return;
      e.preventDefault();
      e.stopPropagation();
      if (vertical) {
        const pitch = Math.max(0, Math.min(map.getMaxPitch(), map.getPitch() + (e.key === 'ArrowUp' ? 10 : -10)));
        map.easeTo({ pitch, duration: 150 });
      } else {
        map.easeTo({ bearing: map.getBearing() + (e.key === 'ArrowLeft' ? -15 : 15), duration: 150 });
      }
    }, true);
    // The right and middle mouse buttons turn and tilt the map round the point under the pointer where the drag
    // starts, which stays under it (Max, 2026-11-13 evening: "should pivot the view at the mouse pointer, not center
    // of frame"); while a train is followed, round the train, which stays where it is (followRotation). The right
    // button is MapLibre's own (around: 'pointer'; tilting also brings the camera closer, as it keeps its distance);
    // the middle one is ours (Max, 2026-11-13): sideways turns, up and down tilts, at MapLibre's speeds (0.8° and
    // 0.5° a pixel), the point kept under the pointer. The browser's own middle-click scrolling is kept off the map.
    followRotation(false);
    let middle = null;
    map.getCanvasContainer().addEventListener('mousedown', (e) => {
      if (e.button !== 1) return;
      e.preventDefault();
      const r = map.getCanvasContainer().getBoundingClientRect(), point = { x: e.clientX - r.left, y: e.clientY - r.top };
      const at = map.unproject([point.x, point.y]);
      // The point to turn round: under the pointer (not when following: the camera holds the train, above).
      middle = { x: e.clientX, y: e.clientY, point, anchor: following ? null : { lon: at.lng, lat: at.lat } };
    });
    window.addEventListener('mousemove', (e) => {
      if (!middle) return;
      if (!(e.buttons & 4)) { middle = null; return; }   // let go outside the window
      const dx = e.clientX - middle.x, dy = e.clientY - middle.y;
      middle.x = e.clientX;
      middle.y = e.clientY;
      const bearing = map.getBearing() + dx * 0.8, pitch = Math.max(0, Math.min(map.getMaxPitch(), map.getPitch() - dy * 0.5));
      if (!middle.anchor) return map.jumpTo({ bearing, pitch });
      const tr = map._camera.transform.clone();
      tr.setBearing(bearing);
      tr.setPitch(pitch);
      map.jumpTo({ bearing, pitch, center: centreHolding(middle.anchor, middle.point, tr) });
    });
    window.addEventListener('mouseup', (e) => { if (e.button === 1) middle = null; });
    map.on('render', placeNearLabels);
    map.on('render', placePastLabels);
    map.on('zoom', groupsAtZoom);   // (the labels' groups held back further out: src setTrains)
    // (the drawing context lost and back, or the map's workers restarted: MapLibre rebuilds the style from a snapshot that
    // can't hold the page's own layers (the drops, the 3D trains): added again in their places once it is in; the review
    // of 2026-12-02. Before, the drops were a map source and came back with it; the 3D trains never did)
    map.on('webglcontextrestored', () => {
      const again = () => {
        if (!map.getLayer('train-dots')) map.addLayer(dotLayer, map.getLayer('trains-3d') ? 'trains-3d' : map.getLayer('train-labels') ? 'train-labels' : undefined);
        if (createTrainLayer && !map.getLayer('trains-3d')) add3d();
        dotsHeld = null;
        map.triggerRepaint();
      };
      if (map.isStyleLoaded()) again(); else map.once('style.load', again);
    });
    map.on('render', () => { mapDraws++; });
    // A mouse over a train's drop shows its label (Max, 2026-11-25: "Hovering over a drop or train should show it's
    // label"): where the map leaves labels out (further out, or overlapping) and close in alike; the selected train has
    // its own. Kept on its train as it moves (re-read under the mouse every frame while it is there).
    // (the drops are the page's own since 2026-12-02: entering and leaving one is worked out here, as the map's layer
    // events did: the pointer over a drop's tap area)
    // A real mouse's only (the review before version 1, r3-4: a finger's tap makes the browser send a pretend mouse
    // move, so a tap on a drop inside an "N trains" label left the drop's hover label on the map, for as long as a
    // drop was near that point: a finger sends no mouseleave). The same test as the map's .touch class (showPointer).
    let hoverAt = null, overDrop = false;
    map.on('mousemove', (e) => {
      if (!mouse?.matches) return;
      const f = dotLayer.dotsIn([[e.point.x, e.point.y], [e.point.x, e.point.y]])[0];
      if (f) {
        if (!overDrop) { overDrop = true; map.getCanvas().style.cursor = 'pointer'; }
        hoverAt = e.point;
        hoverLabel(f);
      } else if (overDrop) { overDrop = false; map.getCanvas().style.cursor = ''; hoverLabel(null); }
    });
    map.on('render', hoverFollow);
    hoverFollowNow = hoverFollow;
    function hoverFollow() {
      if (!hoverAt || !hoverEl.isConnected) return;
      if (!mouse?.matches) { hoverAt = null; hoverLabel(null); return; }   // (the mouse unplugged meanwhile)
      const pad = 6, f = dotLayer.dotsIn([[hoverAt.x - pad, hoverAt.y - pad], [hoverAt.x + pad, hoverAt.y + pad]])[0];
      hoverLabel(f ?? null);
    }
    map.getCanvas().addEventListener('mouseleave', () => { hoverAt = null; hoverLabel(null); });
    // Pressed and held on the map: every label goes while held, back on release (Max, 2026-11-25: "Clicking and holding
    // on map should just hide all labels when held. Return when released"): the map's own (trains', stations', places')
    // text and the route's pills, and the page's labels on it. A plain click or tap shows no change (only after HOLD_MS).
    const HOLD_MS = 180;
    let holdTimer = 0, held = null;
    const hideLabels = (on) => {
      if (on === Boolean(held)) return;
      if (on) {
        held = new globalThis.Map();
        for (const l of map.getStyle().layers) {
          if (l.type !== 'symbol') continue;
          const text = l.layout?.['text-field'] !== undefined, pill = l.id === 'route-names';
          if (!text && !pill) continue;
          held.set(l.id, { text: text ? map.getPaintProperty(l.id, 'text-opacity') : undefined, icon: pill ? map.getPaintProperty(l.id, 'icon-opacity') : undefined, text0: text, pill });
          if (text) map.setPaintProperty(l.id, 'text-opacity', 0);
          if (pill) map.setPaintProperty(l.id, 'icon-opacity', 0);
        }
      } else {
        for (const [id, v] of held) {
          if (!map.getLayer(id)) continue;
          if (v.text0) map.setPaintProperty(id, 'text-opacity', v.text ?? 1);
          if (v.pill) map.setPaintProperty(id, 'icon-opacity', v.icon ?? 1);
        }
        held = null;
      }
      document.documentElement.classList.toggle('labels-held', on);
    };
    // (one finger only: a second one is a pinch, which zooms with the labels kept; Max, 2026-11-26: "When zooming with two
    // fingers, dont hide labels. Only when tapping and holding")
    const down = new Set();
    map.getCanvasContainer().addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      down.add(e.pointerId);
      clearTimeout(holdTimer);
      if (down.size > 1) { hideLabels(false); return; }
      holdTimer = setTimeout(() => hideLabels(true), HOLD_MS);
    });
    const release = (e) => {
      if (e.type === 'blur') down.clear(); else down.delete(e.pointerId);
      clearTimeout(holdTimer);
      hideLabels(false);
    };
    for (const ev of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(ev, release);
    resolve();
  }));

  // ---- The selected train: ring, dot and label as one marker on top of the map ----
  // The map's own layers get their data through a background worker, a frame or more late; while the camera follows
  // a train every frame, a ring drawn by them jitters around the train. The marker is placed in the same frame as
  // the camera (setSelectedPlace), so it can't lag.
  const selEl = document.createElement('div');
  selEl.className = 'sel-train';
  selEl.innerHTML = '<div class="sel-dot"><svg viewBox="0 0 64 64" aria-hidden="true"><path d="" ' +
    'fill="currentColor" stroke="#fff" stroke-width="6" stroke-linejoin="round"/></svg></div>';
  const selDot = selEl.firstChild, selShape = selEl.querySelector('path');
  const selLabel = Object.assign(document.createElement('div'), { className: 'sel-label', hidden: true });
  // Its card and ring with the arrow to the train as one outline (Max, 2026-11-22: a separate arrow left dark wedges
  // where it met the label's round end: "its separate elements, without perfect clearances"): bubblePath.
  const selBg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  selBg.setAttribute('class', 'sel-bg');
  selBg.setAttribute('aria-hidden', 'true');
  const selBgPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  selBg.appendChild(selBgPath);
  let selBgFor = '';
  // Placed to the exact (fractional) pixel: rounded to whole pixels, the ring flickered between two pixels on phones,
  // whose screen middle falls on a half pixel (measured 2026-11-12: moved in 4 of 10 frames; 0 with this).
  // (lying on the map, tilted with it like the other trains' symbols, not upright facing the screen: Max, 2026-11-24 "When
  // a train is selected the drop is 2d flat. Should be 3d like the others")
  const selMarker = new Marker({ element: selEl, anchor: 'center', subpixelPositioning: true, pitchAlignment: 'map', rotationAlignment: 'map' });
  let selShown = false, selText = '', selClass = '';
  // The selected train's label: its own element, not inside the marker, placed by us on whole screen (device) pixels.
  // The marker sits at the exact fraction (the ring needs it); a label inside it snapped a pixel back and forth when a
  // followed train hovered at a pixel's edge (Max, 2026-11-15/16: "the label pill vibrates"). Chrome took a correction
  // inside the marker; Firefox snaps the marker itself to whole pixels, so that correction then landed half a pixel off
  // (measured in Firefox at 100 %, zoom 9: 26 of 39 frames jumped). Out of the marker there is nothing to snap above it.
  // It moves on when the train has gone 0.75 of a device pixel from where its label is held.
  // Its arrow points at the train: under it, else above, else beside it (Max, 2026-11-22: "Small arrows pointing to the
  // train dynamically moving around"), like the other trains' bubbles. A side is free where no station's name is: close
  // in the names' boxes (placeStationNames), further out the map's own names there. It keeps its side while that is
  // free, looked at again at most every SEL_SIDE_MS.
  // (The same placing for Rewind's bubble over a picked train, src/day-view.js, through labelAt below: Max, 2026-11-27,
  // its bubble "covers the train" and "jitters"; it sat 14 px over the train's middle, on whole CSS pixels.)
  const selHold = { side: 'down', sideAt: 0, held: null };
  const SEL_SIDE_MS = 200;
  const selBox = (side, p, w, h, dy, dx) => {
    const x = side === 'right' ? p.x + dx : side === 'left' ? p.x - dx - w : p.x - w / 2;
    const y = side === 'down' ? p.y + dy : side === 'up' ? p.y - dy - h : p.y - h / 2;
    return { x, y, l: x, r: x + w, t: y, b: y + h };
  };
  function selSideFree(b) {
    if (nameEls.size) return !nameBoxes.some(o => o.l < b.r && b.l < o.r && o.t < b.b && b.t < o.bt);
    const layers = ['station-names', 'route-names'].filter(id => map.getLayer(id));
    return !layers.length || !map.queryRenderedFeatures([[b.l, b.t], [b.r, b.b]], { layers }).length;
  }
  // A label's outline with its arrow (TAIL_W wide at its foot, TAIL_L long) on the side towards its train, in the label's
  // own pixels; `side` is where the label is from the train. Corners round by up to 12 px (as the label's own); where the
  // arrow sits on an end too short to stand straight on, that end is a half circle and the arrow's foot meets it on the
  // circle, so the outline has no gap or step.
  const TAIL_W = 12, TAIL_L = 7;
  function bubblePath(w, h, side) {
    const a = TAIL_W / 2, L = TAIL_L, f = n => +n.toFixed(2);
    const r = Math.min(12, h / 2), endR = h - 2 * r < 2 * a ? h / 2 : r;
    const tr = side === 'left' ? endR : r, br = tr, tl = side === 'right' ? endR : r, bl = tl;
    let d = `M${f(tl)},0`;
    if (side === 'down') d += `L${f(w / 2 - a)},0L${f(w / 2)},${-L}L${f(w / 2 + a)},0`;
    d += `L${f(w - tr)},0`;
    if (side === 'left' && tr === h / 2) {
      const dx = Math.sqrt(tr * tr - a * a);
      d += `A${f(tr)},${f(tr)} 0 0 1 ${f(w - tr + dx)},${f(h / 2 - a)}L${f(w + L)},${f(h / 2)}L${f(w - tr + dx)},${f(h / 2 + a)}A${f(tr)},${f(tr)} 0 0 1 ${f(w - tr)},${f(h)}`;
    } else {
      d += `A${f(tr)},${f(tr)} 0 0 1 ${f(w)},${f(tr)}`;
      if (side === 'left') d += `L${f(w)},${f(h / 2 - a)}L${f(w + L)},${f(h / 2)}L${f(w)},${f(h / 2 + a)}`;
      d += `L${f(w)},${f(h - br)}A${f(br)},${f(br)} 0 0 1 ${f(w - br)},${f(h)}`;
    }
    if (side === 'up') d += `L${f(w / 2 + a)},${f(h)}L${f(w / 2)},${f(h + L)}L${f(w / 2 - a)},${f(h)}`;
    d += `L${f(bl)},${f(h)}`;
    if (side === 'right' && bl === h / 2) {
      const dx = Math.sqrt(bl * bl - a * a);
      d += `A${f(bl)},${f(bl)} 0 0 1 ${f(bl - dx)},${f(h / 2 + a)}L${-L},${f(h / 2)}L${f(bl - dx)},${f(h / 2 - a)}A${f(bl)},${f(bl)} 0 0 1 ${f(bl)},0`;
    } else {
      d += `A${f(bl)},${f(bl)} 0 0 1 0,${f(h - bl)}`;
      if (side === 'right') d += `L0,${f(h / 2 + a)}L${-L},${f(h / 2)}L0,${f(h / 2 - a)}`;
      d += `L0,${f(tl)}A${f(tl)},${f(tl)} 0 0 1 ${f(tl)},0`;
    }
    return `${d}Z`;
  }
  // A label w × h by a train's screen point p: its side (under it first, else above, right, left: where no station's
  // name is; looked at again at most every SEL_SIDE_MS) and its top left, held on whole device pixels until the train
  // has gone 0.75 of one. hold: the label's own { side, sideAt, held } (held: { x, y }, null to place it afresh).
  // dy, dx: how far below/beside the point it starts (clear of the ring). onScreen: a side that would leave the screen
  // isn't free either (under or over it, the owner slides it along the screen; beside it, it can't: Rewind's bubble
  // ran off the right edge, 2026-11-27).
  // lookSide: false keeps the side it has (the map's 'move' call: see holdLabel).
  function placeBy(hold, p, w, h, dy, dx, onScreen = false, lookSide = true) {
    const now = performance.now();
    const { clientWidth: W, clientHeight: H } = box;
    const fits = (s, b) => !onScreen || (s === 'down' || s === 'up' ? b.t >= 4 && b.b <= H - 4 : b.l >= 4 && b.r <= W - 4 && b.t >= 4 && b.b <= H - 4);
    const free = s => { const b = selBox(s, p, w, h, dy, dx); return fits(s, b) && selSideFree(b); };
    // (the page's station names placed for this very camera first: just after a jump they still stand where the last
    // view had them, and a label looking for a free side hopped round its train; since 2026-12-02 they are the page's
    // from zoom 11, label-side-check)
    if (!hold.held || (lookSide && namesCurrent() && now - hold.sideAt > SEL_SIDE_MS)) {
      hold.sideAt = now;
      let side = hold.side;
      if (!free(side)) side = SIDES.find(free) ?? 'down';
      else if (side !== 'down') side = SIDES.find(s => s === side || free(s));   // back under it when free
      if (side !== hold.side) { hold.side = side; hold.held = null; }
    }
    const { x, y } = selBox(hold.side, p, w, h, dy, dx);
    const dpr = window.devicePixelRatio || 1, slack = 0.75 / dpr;
    if (!hold.held || Math.abs(x - hold.held.x) > slack || Math.abs(y - hold.held.y) > slack) {
      hold.held = { x: Math.round(x * dpr) / dpr, y: Math.round(y * dpr) / dpr };
    }
    // (to another side: its offset from the train glides there, src/label-glide.js; shown: where to draw it now. g:
    // null when it is put afresh, hidden meanwhile or another train's)
    hold.g ??= {};
    const [gx, gy] = glide(hold.g, hold.side, [hold.held.x - p.x, hold.held.y - p.y], now);
    hold.shown = gliding(hold.g) ? { x: p.x + gx, y: p.y + gy } : hold.held;
    return hold;
  }
  // How far from a train's point a label starts: from a 3D train's point, else clear of its ring (the selected train's
  // marker, else a dot's).
  function labelGap() {
    const model = selShown ? selEl.classList.contains('model') : modelsAt(map.getZoom());
    if (model) return { dy: LABEL_DY, dx: SIDE_DX };
    if (!selShown) return { dy: 19, dx: 19 };
    const [w, h] = selElSize();
    return { dy: h / 2 + 8, dx: w / 2 + 8 };
  }
  // (the marker's and the label's sizes read once per look, not in every frame: each read made the page lay itself out
  // again after the frame's moves, twice a frame; 2026-12-02. The marker's box by its class and ring size, its box on the
  // screen also by the camera's tilt and turn (it lies on the map); the label's by its words and side, and a watcher for
  // anything else (the font coming, the text size))
  let selElKey = null, selElDims = null, selRectKey = null, selRectDims = null, selLabelDims = null;
  const selElSize = () => {
    const key = `${selEl.className}|${selEl.style.width}|${selEl.style.height}`;
    if (key !== selElKey) { selElKey = key; selElDims = [selEl.offsetWidth, selEl.offsetHeight]; }
    return selElDims;
  };
  const selRectSize = () => {
    const key = `${selEl.className}|${selEl.style.width}|${selEl.style.height}|${map.getPitch()}|${map.getBearing()}`;
    if (key !== selRectKey) { selRectKey = key; const r = selEl.getBoundingClientRect(); selRectDims = [r.width, r.height]; }
    return selRectDims;
  };
  const selLabelSize = () => (selLabelDims ??= [selLabel.offsetWidth, selLabel.offsetHeight]);
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => { selLabelDims = null; selElKey = null; selRectKey = null; }).observe(selLabel);
  }
  // e: the map's 'move' event. That call comes before the station names are placed for the new view (after the map
  // draws), so there the label only moves with its train and keeps its side; the frame's own call chooses it (2026-12-01:
  // after a quick drag a name still standing where the label was going made it hop round its train and glide back
  // 0.2 s later; Max's pick A; tools/label-side-check.mjs).
  function holdLabel(e) {
    if (!selShown) return;
    const [w, h] = selLabelSize();
    if (!w) { selLabelDims = null; return; }
    if (selBg.parentNode !== selLabel) selLabel.prepend(selBg);
    const p = map.project(selMarker.getLngLat());   // where the map puts the marker's middle
    const { dy, dx } = labelGap(), was = selHold.side;
    placeBy(selHold, p, w, h, dy, dx, false, !e);
    if (selHold.side !== was) {
      selLabel.classList.remove(was);
      if (selHold.side !== 'down') selLabel.classList.add(selHold.side);
      selLabelDims = null;
    }
    // The outline drawn round the label, its ring 2 px out from it as before (the path 1 px out, its stroke 2 px).
    // (no pointer while it glides round its train: it pointed the new way from the old place)
    const moving = gliding(selHold.g), bgFor = `${w}|${h}|${moving ? 'none' : selHold.side}`;
    if (bgFor !== selBgFor) { selBgFor = bgFor; selBgPath.setAttribute('d', bubblePath(w + 2, h + 2, moving ? 'none' : selHold.side)); }
    const tf = `translate(${selHold.shown.x}px, ${selHold.shown.y}px)`;
    if (selLabel.style.transform !== tf) selLabel.style.transform = tf;
    if (moving && !selGlideAsked) { selGlideAsked = true; requestAnimationFrame(() => { selGlideAsked = false; holdLabel(); }); }
  }
  let selGlideAsked = false;

  // ---- Close in, the trains' labels ----
  // From the zoom where the models show, each train's label (company above number and lateness) and the "3 trains"
  // label of trains standing close together (Max, 2026-11-12: labels stacked at Stockholm C) are page elements,
  // placed after every frame the map draws, from the same places as the 3D trains (Max, 2026-11-14, from his note
  // "train labels flicker when zoomed in close": drawn by the map they were redone about 10 times a second through
  // its background worker and sawed up to 3 px, at most 10, behind their trains). The selected train has its own
  // label (its marker, above these). Further out the map draws the labels (train-labels), leaving out overlaps.
  const nearBox = document.createElement('div');
  nearBox.className = 'near-labels';
  map.getCanvasContainer().appendChild(nearBox);   // before the selection marker, which is added later: it stays on top
  const pastBox = document.createElement('div');   // Rewind's labels further out (placePastLabels)
  pastBox.className = 'past-labels';
  map.getCanvasContainer().appendChild(pastBox);
  // The label of the train under the mouse (a computer), as a close-in bubble; null takes it away.
  const hoverEl = Object.assign(document.createElement('div'), { className: 'near-label hover' });
  let hoverId = null, hoverMoreOf = null;   // (hoverMore: Rewind adds the company and the trip's ends)
  function hoverLabel(f) {
    const id = f && !f.properties.point_count ? f.properties.id : null;
    if (!id || id === selected || nearEls.has(id)) { if (hoverId) { hoverEl.remove(); hoverId = null; } return; }
    if (id !== hoverId) {
      hoverId = id;
      const { number, minutes, rest } = splitLabel(f.properties.label ?? '');
      const el = (tag, cls, txt) => Object.assign(document.createElement(tag), { className: cls, textContent: txt });
      hoverEl.classList.toggle('stale', f.properties.stale === true);
      const more = hoverMoreOf?.(id);
      hoverEl.replaceChildren(...(more?.company ? [el('span', 'co', more.company)] : []), el('b', '', number), ...(minutes === null || minutes === 0 ? [] : [el('span', `m ${lateClass(minutes)}`, minutesText(minutes))]), ...(rest ? [rest] : []),
        ...(more?.ends ? [el('span', 'ends', more.ends)] : []));
      hoverEl.classList.toggle('more', Boolean(more));
      if (!hoverEl.isConnected) nearBox.appendChild(hoverEl);
    }
    const q = map.project(f.geometry.coordinates);
    hoverEl.style.transform = `translate(${q.x.toFixed(1)}px, ${(q.y + LABEL_DY).toFixed(1)}px) translateX(-50%)`;
  }
  // The stations' names close in, above the trains' labels (Max, 2026-11-13: station names "always on top of other
  // labels"; the map's own names can't be above page elements). A name that would overlap one already placed is
  // left out, as the map does, in the same order every frame so names don't swap.
  const namesBox = document.createElement('div');
  namesBox.className = 'station-names';
  map.getCanvasContainer().appendChild(namesBox);
  const nameEls = new globalThis.Map();   // station signature -> its element
  const NAME_DY = 15.4;   // the name's bottom above the station's point (as the map's: 1.1 em of 14 px)
  const NAME_DX = 11;     // a name beside its station: its near edge this far from the station's point (the circle 7 px)
  const NAME_DOWN = 10;   // a name under its station: its top this far below the point
  // Where a name may go, in turn (Settings → Debug → Station names / Route station names: place; Max 2026-11-22,
  // pick 4: right of the circle, else left, above, below; a side running off the screen's edge only if none other is free).
  const NAME_SIDES = { auto: ['right', 'left', 'up', 'down'], right: ['right'], above: ['up'] };
  const nameBox = (side, x, y, w, h, pill) => {
    const l = side === 'right' ? x + NAME_DX : side === 'left' ? x - NAME_DX - w : x - w / 2;
    const t = side === 'up' ? y - NAME_DY - (pill ? 3 : 0) - h : side === 'down' ? y + NAME_DOWN : y - h / 2;
    return { l, r: l + w, t, bt: t + h };
  };
  // A name's offset from its station at each side: pixels across and down, then how much of its own width and height it
  // is moved back (right: its middle level with the station; left: its right end there; above: its bottom; below: its top)
  const NAME_AT = { right: [NAME_DX, 0, 0, 50], left: [-NAME_DX, 0, 100, 50], up: [0, -NAME_DY, 50, 100], down: [0, NAME_DOWN, 50, 0] };
  // (a name going to another side glides there, src/label-glide.js; placed again every frame meanwhile)
  let namesGliding = false;
  // What the names were last placed for: the camera, the map's size, the stations and the open train's route. The
  // names were placed again after every drawing of the map, also when only a train had moved (every station in
  // Sweden projected each time; Codex's beta review point 9, 2026-11-19).
  let namesFor = null;
  function placeStationNames(W, H) {
    if (!namesOnPage()) {
      if (nameEls.size) { namesBox.replaceChildren(); nameEls.clear(); }
      namesGliding = false;
      namesFor = null;
      return;
    }
    const c = map.getCenter();
    const key = [c.lng, c.lat, map.getZoom(), map.getBearing(), map.getPitch(), W, H, routeSigs, data.stations, data['route-names'],
      settings.nameSide, settings.pillSide];
    if (namesFor && !namesGliding && key.every((v, i) => v === namesFor[i])) return;
    namesFor = key;
    namesCam = camNow();
    const now = performance.now();
    let still = true;
    const placed = [], keep = new Set(), onRoute = new Set(routeSigs), smallNow = map.getZoom() < SMALL_UNTIL;
    const order = onRoute.size ? [...data['route-names'].features, ...data.stations.features.filter(f => !onRoute.has(f.properties.sig))] : data.stations.features;
    // (a quick look at its place first: every station in Sweden was put on the screen in every frame the camera moved;
    // the view's bounds with half their size round them hold every name the screen's test below lets through, tilted up
    // to 50°; tilted more, every station as before; 2026-12-02)
    const bb = map.getPitch() <= 50 ? map.getBounds() : null;
    const bw = bb && (bb.getEast() - bb.getWest()) * 0.5, bh = bb && (bb.getNorth() - bb.getSouth()) * 0.5;
    for (const f of order) {
      if (bb) { const [lo, la] = f.geometry.coordinates; if (lo < bb.getWest() - bw || lo > bb.getEast() + bw || la < bb.getSouth() - bh || la > bb.getNorth() + bh) continue; }
      const q = map.project(f.geometry.coordinates);
      if (q.x < -120 || q.x > W + 120 || q.y < -20 || q.y > H + 60) continue;
      // A smaller station's name, further out than SMALL_UNTIL: small and grey (src/css/map.css .station-name.small).
      const { sig, name } = f.properties, pill = onRoute.has(sig), isSmall = smallNow && f.properties.small === 1 && !pill;
      // Its box, guessed from its text (reading the page's sizes would make it lay out again).
      const w = String(name).length * (isSmall ? 6.3 : 7.6) + (pill ? 18 : 6), h = pill ? 22 : isSmall ? 15 : 18;
      let side = null, b = null;
      for (const s of NAME_SIDES[(pill ? settings.pillSide : settings.nameSide)] ?? NAME_SIDES.auto) {
        const o = nameBox(s, q.x, q.y, w, h, pill);
        if (placed.some(p => p.l < o.r && o.l < p.r && p.t < o.bt && o.t < p.bt)) continue;
        if (o.l < 4 || o.r > W - 4) { if (!b) { side = s; b = o; } continue; }   // off the screen's side: another first
        side = s; b = o;
        break;
      }
      if (!b) continue;
      placed.push(b);
      keep.add(sig);
      let el = nameEls.get(sig);
      if (!el) {
        el = Object.assign(document.createElement('div'), { className: 'station-name', textContent: name });
        el.dataset.sig = sig;
        namesBox.appendChild(el);
        nameEls.set(sig, el);
      }
      el.classList.toggle('pill', pill);
      el.classList.toggle('small', isSmall);
      el.classList.toggle('side', side !== 'up');   // (a pill sits 3 px higher only above its station: src/css/map.css)
      el._g ??= {};
      const [ox, oy, px, py] = glide(el._g, side, NAME_AT[side], now);
      if (gliding(el._g)) still = false;
      el.style.transform = `translate(${(q.x + ox).toFixed(1)}px, ${(q.y + oy).toFixed(1)}px) translate(${(-px).toFixed(1)}%, ${(-py).toFixed(1)}%)`;
    }
    namesGliding = !still;
    for (const [sig, el] of nameEls) if (!keep.has(sig)) { el.remove(); nameEls.delete(sig); }
    nameBoxes = placed;
  }
  // The station whose name (close in) is under a point of the map, or null.
  function stationNameAt(pt) {
    if (!nameEls.size) return null;
    const c = box.getBoundingClientRect(), x = pt.x + c.left, y = pt.y + c.top;
    for (const [sig, el] of nameEls) {
      const r = el.getBoundingClientRect();
      if (x >= r.left - 3 && x <= r.right + 3 && y >= r.top - 3 && y <= r.bottom + 3) return sig;
    }
    return null;
  }
  let nearProps = new globalThis.Map();   // id -> the properties setTrains got for each train near the view
  const nearEls = new globalThis.Map();   // key -> { el, text, ids }
  const LABEL_DY = 16;   // the bubble's top (its pointer's tip) below the train's point
  // A bubble never covers a station's name (they are placed first: placeStationNames; the Soft look, 2026-11-15).
  let nameBoxes = [];
  let namesCam = null;   // the camera the page's names were last placed for
  const camNow = () => { const c = map.getCenter(); return `${c.lng},${c.lat},${map.getZoom()},${map.getBearing()},${map.getPitch()}`; };
  const namesCurrent = () => !nameEls.size || namesCam === camNow();
  // Where a bubble goes: under its train, else above it, else beside it (right, then left), its pointer towards the
  // train; never pushed further away (Max, 2026-11-15: bubbles pushed down past a name ended up far from their
  // trains). Where every place is taken: the one covering the least, the name still on top. A bubble keeps its place
  // while that is free, and goes back to one before it only when that one is free with SPARE_PX to spare, so it
  // doesn't jump to and fro as its train moves (Max's pick B, 2026-11-19).
  const SIDES = ['down', 'up', 'right', 'left'];
  const SIDE_DX = 22;        // a bubble beside its train: its pointer's tip this far from the train's point
  const BUBBLE_MARGIN = 10;  // room kept left and right of a bubble (as before: half its width + 10)
  const SPARE_PX = 6;
  // A bubble's box (with its margin) at a side; w is half its width plus the margin, h its height.
  function bubbleBox(side, x, y, w, h) {
    if (side === 'down' || side === 'up') {
      const t = side === 'down' ? y + LABEL_DY : y - LABEL_DY - h;
      return { l: x - w, r: x + w, t, b: t + h };
    }
    const bw = 2 * (w - BUBBLE_MARGIN), t = y - h / 2;
    const l = side === 'right' ? x + SIDE_DX - BUBBLE_MARGIN : x - SIDE_DX - bw - BUBBLE_MARGIN;
    return { l, r: l + bw + 2 * BUBBLE_MARGIN, t, b: t + h };
  }
  // The bubbles already placed in this frame (their boxes without the margin): a bubble steps aside from them as from
  // the names (Max, 2026-11-28, UI review picture 2: trains 40-100 px apart each had a bubble, and those lay on top of
  // each other, "3900 7919 2 tåg").
  let bubbleBoxes = [];
  // Close trains share "N trains" only when their own bubbles can't each find a side free of the names and the bubbles
  // placed before (Max, 2026-11-28: "The merge to 'n tåg' is a bit hard. A lot of times it looks like there is plenty
  // of room to show all labels"; his yes to the pictures, the downsides accepted: two trains almost on one spot get two
  // bubbles pointing there, a bubble may lie partly over the trains). A hold so a pair doesn't flip as its trains move:
  // merged, they part only with SPARE_PX to spare; parted, they merge only when there is no room at all.
  let parted = new Set(), partedNow = new Set();   // (the groups shown parted: their trains' ids)
  const bubbleW = pr => (String(pr.label).length * 8 + 30) / 2 + 10;   // (half a bubble's width and its margin)
  function partsOf(g, now = performance.now()) {
    if (g.length < 2) return [g];
    const key = g.map(o => o.id).join('|'), pad = parted.has(key) ? 0 : SPARE_PX, n0 = bubbleBoxes.length;
    // (parted or merged a moment ago: kept so a while, LABEL_STAY_MS; Rewind at ×60 flipped them in every frame)
    const was = partedAt.get(key);
    if (was && now - was.since < LABEL_STAY_MS) {
      if (!was.parted) return [g];
      partedNow.add(key);
      return g.map(o => [o]);
    }
    const fits = g.every((o) => {
      const w = bubbleW(o.pr), side = SIDES.find(sd => coveredAt(sd, o.x, o.y, w, 26, pad) === 0);
      if (!side) return false;
      const b = bubbleBox(side, o.x, o.y, w, 26);
      bubbleBoxes.push({ l: b.l + BUBBLE_MARGIN, r: b.r - BUBBLE_MARGIN, t: b.t, b: b.b });
      return true;
    });
    bubbleBoxes.length = n0;
    if (!was || was.parted !== fits) partedAt.set(key, { parted: fits, since: now });
    if (!fits) return [g];
    partedNow.add(key);
    return g.map(o => [o]);
  }
  // How much of the stations' names and the bubbles placed before a bubble at a side would cover (square pixels; pad:
  // grown by that much).
  function coveredAt(side, x, y, w, h, pad = 0) {
    const b = bubbleBox(side, x, y, w, h);
    let a = 0;
    for (const o of nameBoxes) {
      const dx = Math.min(b.r + pad, o.r) - Math.max(b.l - pad, o.l), dy = Math.min(b.b + pad, o.bt) - Math.max(b.t - pad, o.t);
      if (dx > 0 && dy > 0) a += dx * dy;
    }
    const l = b.l + BUBBLE_MARGIN, r = b.r - BUBBLE_MARGIN;
    for (const o of bubbleBoxes) {
      const dx = Math.min(r + pad, o.r) - Math.max(l - pad, o.l), dy = Math.min(b.b + pad, o.b) - Math.max(b.t - pad, o.t);
      if (dx > 0 && dy > 0) a += dx * dy;
    }
    return a;
  }
  function placeBubble(x, y, w, h, current) {
    const keep = current && coveredAt(current, x, y, w, h) === 0;
    for (const s of SIDES) {
      if (s === current && keep) return s;
      if (coveredAt(s, x, y, w, h, keep ? SPARE_PX : 0) === 0) return s;
    }
    let best = current ?? 'down', least = coveredAt(best, x, y, w, h);
    for (const s of SIDES) { const a = coveredAt(s, x, y, w, h); if (a < least) { best = s; least = a; } }
    return best;
  }
  // Trains close on the screen gathered in groups that hold (Max, 2026-12-02, Rewind at ×60: "all the labels är suuuuper
  // stuttery"; "Issue is a every zoom level": trains pass each other in every frame there, and groups formed afresh each
  // frame came and went, a label shown for a frame). The groups of the frame before are kept while their trains stay
  // within 1.5 × r of their middle, or while their label has just come (staying); the other trains, in order, each with
  // those within r that have been close to it for LABEL_APPEAR_MS and whose own label hasn't just come. chain: a group
  // also takes in the trains within r of any train in it (as the map's own groups did further out: five trains bunched
  // at Stockholm C are "5 trains", not "2 trains" and three left out); kept then while each stays within 1.5 × r of
  // another in it. hold: { groups: [[id, ...]], close: Map 'a|b' -> since }, kept between frames. pts: [{ id, x, y }].
  // Each group's ids sorted.
  const LABEL_APPEAR_MS = 150;            // how long trains are close before they share a label, or a label has room before it comes
  const LABEL_STAY_MS = 400;              // how long a label that has come stays as it is at least
  const labelKeyOf = g => (g.length === 1 ? g[0].id : `g:${g.map(p => p.id).sort().join('|')}`);
  function holdGroups(pts, r, hold, staying, now, order, chain = false) {
    const byId = new globalThis.Map(pts.map(p => [p.id, p])), used = new Set(), groups = [], close = new Set();
    const middle = g => [g.reduce((s, p) => s + p.x, 0) / g.length, g.reduce((s, p) => s + p.y, 0) / g.length];
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const together = (g) => { const [cx, cy] = middle(g); return g.every(p => Math.hypot(p.x - cx, p.y - cy) <= r * 1.5); };
    // (a pair close long enough to share a label)
    const joins = (a, b) => {
      if (dist(a, b) > r || staying(b.id)) return false;
      const pair = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
      close.add(pair);
      if (!hold.close.has(pair)) hold.close.set(pair, now);
      return now - hold.close.get(pair) >= LABEL_APPEAR_MS;
    };
    if (chain) return chained();
    for (const ids of hold.groups) {
      const g = ids.map(id => byId.get(id));
      if (g.some(p => !p || used.has(p.id))) continue;
      if (staying(labelKeyOf(g)) || together(g)) { groups.push(g); for (const p of g) used.add(p.id); }
    }
    const loose = pts.filter(p => !used.has(p.id)).sort(order);
    for (const p of loose) {
      if (used.has(p.id)) continue;
      const g = [p];
      used.add(p.id);
      if (!staying(p.id)) {
        for (const o of loose) if (!used.has(o.id) && joins(p, o)) { g.push(o); used.add(o.id); }
      }
      groups.push(g);
    }
    return done();
    // Chained (further out, as the map's own groups): the trains linked where they were in one group and are still within
    // 1.5 × r, or have been within r for LABEL_APPEAR_MS; each linked bunch one group, as a whole (a held group takes in
    // a train come close to any of its trains, two meet as one). A label that has just come keeps its trains as they are.
    function chained() {
      const was = new globalThis.Map();   // id -> its group of the frame before (its index)
      hold.groups.forEach((ids, i) => { for (const id of ids) was.set(id, i); });
      for (const ids of hold.groups) {   // (frozen: a group whose label has just come)
        const g = ids.map(id => byId.get(id));
        if (!g.some(p => !p) && staying(labelKeyOf(g))) { groups.push(g); for (const p of g) used.add(p.id); }
      }
      const free = pts.filter(p => !used.has(p.id) && !staying(p.id)).sort(order);
      for (const p of pts) if (!used.has(p.id) && staying(p.id)) { groups.push([p]); used.add(p.id); }   // (a train's own label just come)
      const linked = (a, b) => (was.has(a.id) && was.get(a.id) === was.get(b.id) && dist(a, b) <= r * 1.5) || joins(a, b);
      // (each train's neighbours from a grid of 1.5 × r cells, in the free list's order: the same groups and the same pairs
      // marked close as going through every free train for each, without the ~100,000 checks a frame of 300 trains; a
      // pair further apart than 1.5 × r is neither linked nor close; 2026-12-02)
      const cell = r * 1.5, grid = new globalThis.Map(), at = new globalThis.Map();
      free.forEach((p, k) => { at.set(p, k); const key = `${Math.floor(p.x / cell)},${Math.floor(p.y / cell)}`; (grid.get(key) ?? grid.set(key, []).get(key)).push(p); });
      const around = (p) => {
        const cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell), out = [];
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const o of grid.get(`${cx + dx},${cy + dy}`) ?? []) out.push(o);
        return out.sort((m, n) => at.get(m) - at.get(n));
      };
      for (const p of free) {
        if (used.has(p.id)) continue;
        const g = [p];
        used.add(p.id);
        for (let i = 0; i < g.length; i++) for (const o of around(g[i])) if (!used.has(o.id) && linked(g[i], o)) { g.push(o); used.add(o.id); }
        groups.push(g);
      }
      return done();
    }
    function done() {
      for (const pair of hold.close.keys()) if (!close.has(pair)) hold.close.delete(pair);
      for (const g of groups) g.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      hold.groups = groups.filter(g => g.length > 1).map(g => g.map(p => p.id));
      return groups;
    }
  }
  const nearHold = { groups: [], close: new globalThis.Map() };   // (the close-in bubbles' groups: holdGroups)
  const nearSince = new globalThis.Map();   // a close-in bubble's key -> when it came
  const partedAt = new globalThis.Map();    // a group's key -> { parted, since }: when it was last parted or merged
  function placeNearLabels() {
    if (!isReady) return;
    const { clientWidth: W, clientHeight: H } = box, pts = [], now = performance.now();
    let glidingNow = false;
    placeStationNames(W, H);
    if (map.getZoom() < modelZoom()) {
      if (namesGliding) labelsSettling = true;   // (placed again at the page's frame's end: drawTrains)
      if (nearEls.size) { nearBox.replaceChildren(); nearEls.clear(); }
      return;
    }
    for (const x of getTrains3d?.() ?? []) {
      const pr = x.id !== selected && nearProps.get(x.id);
      if (!pr) continue;
      const q = map.project([x.lon, x.lat]);
      if (q.x > -80 && q.y > -80 && q.x < W + 80 && q.y < H + 80) pts.push({ id: x.id, x: q.x, y: q.y, pr });
    }
    // Groups: the trains within GROUP_PX, in a fixed order (so groups don't swap), held from frame to frame (holdGroups).
    const keep = new Set();
    bubbleBoxes = [];
    partedNow = new Set();
    const stayingNear = key => nearEls.has(key) && now - (nearSince.get(key) ?? 0) < LABEL_STAY_MS;
    for (const near of holdGroups(pts, GROUP_PX, nearHold, stayingNear, now, (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
      for (const g of partsOf(near, now)) {
      const one = g.length === 1, key = labelKeyOf(g);
      let n = nearEls.get(key);
      if (!n) {
        n = { el: document.createElement('div'), text: null, ids: g.map(o => o.id) };
        nearBox.appendChild(n.el);
        nearEls.set(key, n);
        nearSince.set(key, now);
      }
      keep.add(key);
      // A train's bubble: its number and minutes, no company line (Max, 2026-11-21, option h B; the toy and the card
      // show the company), and no "On time" (option i B: only minutes that say something; the open train's own label
      // keeps it).
      const text = one ? `${g[0].pr.label}|${g[0].pr.stale}` : `${g.length}${t('nTrains')}`;
      if (text !== n.text) {
        n.text = text;
        if (one) {
          const { label, stale } = g[0].pr;
          const { number, minutes, rest } = splitLabel(label);
          n.el.className = `near-label${stale ? ' stale' : ''}${n.side && n.side !== 'down' ? ` ${n.side}` : ''}`;
          const el = (tag, cls, txt) => Object.assign(document.createElement(tag), { className: cls, textContent: txt });
          n.el.replaceChildren(el('b', '', number),
            ...(minutes === null || minutes === 0 ? [] : [el('span', `m ${lateClass(minutes)}`, minutesText(minutes))]), ...(rest ? [rest] : []));
        } else {
          n.el.className = `near-label group${n.side && n.side !== 'down' ? ` ${n.side}` : ''}`;
          n.el.textContent = text;
        }
      }
      const x = g.reduce((s, o) => s + o.x, 0) / g.length, y = g.reduce((s, o) => s + o.y, 0) / g.length;
      // Its box, guessed from its text (reading the page's sizes every frame would make it lay out again).
      const w = one ? bubbleW(g[0].pr) : 70 / 2 + 10;
      const h = 26;
      // The station's name stays readable, the bubble moves (Max, 2026-11-19: "B", after the "2 trains" bubble lay under
      // "Stockholm C"): placeBubble.
      const side = placeBubble(x, y, w, h, n.side);
      if (side !== n.side) {
        if (n.side && n.side !== 'down') n.el.classList.remove(n.side);
        if (side !== 'down') n.el.classList.add(side);
        n.side = side;
      }
      const b = bubbleBox(side, x, y, w, h);
      bubbleBoxes.push({ l: b.l + BUBBLE_MARGIN, r: b.r - BUBBLE_MARGIN, t: b.t, b: b.b });
      // (its offset from the train: left and top in pixels, and how much of its own width it is moved back (50 %
      // centred under or over it); to another side these glide there, src/label-glide.js, its pointer hidden meanwhile)
      n.g ??= {};
      const across = side === 'down' || side === 'up';
      const [ox, oy, pc] = glide(n.g, side, across ? [0, b.t - y, 50] : [b.l + BUBBLE_MARGIN - x, b.t - y, 0], now);
      const moving = gliding(n.g);
      if (moving) glidingNow = true;
      if (moving !== n.el.classList.contains('gliding')) n.el.classList.toggle('gliding', moving);
      n.el.style.transform = `translate(${(x + ox).toFixed(1)}px, ${(y + oy).toFixed(1)}px)${pc ? ` translateX(${(-pc).toFixed(1)}%)` : ''}`;
      }
    }
    parted = partedNow;
    // (a label on its way round its train, or a name round its station: drawn again next frame, the map otherwise still)
    // (gliding: placed again at the page's frame's end, drawTrains; until 2026-12-02 the map was drawn again for it)
    if (glidingNow || namesGliding) labelsSettling = true;
    // A bubble that goes fades out (round 4; it fades in by CSS), then is removed.
    for (const [key, n] of nearEls) if (!keep.has(key)) { n.el.classList.add('out'); setTimeout(() => n.el.remove(), 160); nearEls.delete(key); nearSince.delete(key); }
    if (partedAt.size > 400) for (const [key, w] of partedAt) if (now - w.since > LABEL_STAY_MS) partedAt.delete(key);
    // (trains about to share a bubble: placed again until they do, also with the map still: at the page's frame's end,
    // drawTrains; until 2026-12-02 the map was drawn again for it)
    if (nearHold.close.size) labelsSettling = true;
  }
  // The close-in label under a point of the map (screen pixels), with 3 px to spare, or null.
  function nearLabelAt(pt) {
    if (!nearEls.size) return null;
    const c = box.getBoundingClientRect();
    for (const n of nearEls.values()) {
      const r = n.el.getBoundingClientRect(), x = pt.x + c.left, y = pt.y + c.top;
      if (x >= r.left - 3 && x <= r.right + 3 && y >= r.top - 3 && y <= r.bottom + 3) return n;
    }
    return null;
  }

  // ---- Rewind's labels further out ----
  // In Rewind, where the map's own labels show (from zoom 6 to where the page's bubbles take over), the page draws them
  // itself, after every frame the map draws, under each dot where the map has just drawn it (Max, 2026-12-02: "all the
  // labels är suuuuper stuttery"; "DO it correctly. No band-aid fixes"). The map's labels came from a grouped source
  // sent at most 5 times a second (sent every frame, the map had no time to place them): at ×60 they trailed their
  // trains by 52 px (median, zoom 11; worst 416) and hopped after them. Sent more often they blinked, whatever was tried
  // (every frame 123 labels a second came or went, without the groups 111, with overlap allowed 127): the map decides
  // afresh at every placing which label to leave out. Here a label shown keeps its place until another really covers it
  // (more than PAST_TOUCH_PX), a new one comes once it has had room to spare for LABEL_APPEAR_MS, and one that has come
  // stays at least LABEL_STAY_MS (at ×60 trains pass each other all the time: a label free for a frame came for a frame);
  // its groups hold (holdGroups). The same words,
  // colours, groups ("3 trains", within LABEL_GROUP_PX), order (those shown, then a group, then the lower train number)
  // and taps; left out where a station's name is. docs/look-and-screens.md "Rewind's train labels";
  // tools/past-labels-check.mjs.
  const pastEls = new globalThis.Map();   // key (a train's id, or 'g:' and its trains' ids) -> { el, text, ids }
  const pastHold = { groups: [], close: new globalThis.Map() };   // the groups, held (holdGroups)
  let pastShown = new Set();              // the keys shown in the frame before
  const PAST_SPARE_PX = 4;                // the room a label not shown yet needs round it
  const PAST_TOUCH_PX = 4;                // how far a label shown may be touched before it goes
  const pastShownSince = new globalThis.Map();  // key -> when it came
  const pastFreeSince = new globalThis.Map();   // key -> when it last began to have room (not shown yet)
  const PAST_DY = 11;                     // its top below its train's point (the map's: 1 em of its 11 px words)
  let pastMeasure = null;                 // (a canvas's text measuring, for the labels' widths)
  const pastWidths = new globalThis.Map();
  const pastWidth = (text) => {
    let w = pastWidths.get(text);
    if (w === undefined) {
      pastMeasure ??= document.createElement('canvas').getContext('2d');
      pastMeasure.font = `700 11px ${getComputedStyle(document.documentElement).getPropertyValue('--font') || 'sans-serif'}`;
      w = Math.ceil(pastMeasure.measureText(text).width);
      if (pastWidths.size > 2000) pastWidths.clear();
      pastWidths.set(text, w);
    }
    return w;
  };
  // Is a station's or route's name in box q ([l, t, r, b])? The answer kept while the camera stays, at most a second (a
  // name whose tile comes later is then seen): Rewind's labels asked the map 39 times a frame, mostly the same boxes.
  let nameCam = '', nameAsked = new globalThis.Map(), nameAt = 0;
  const NAME_SOURCES = new Set(['openmaptiles', 'stations', 'route-names']);   // (where the names asked about come from)
  function onName(q, names) {
    const c = map.getCenter(), cam = `${c.lng},${c.lat},${map.getZoom()},${map.getBearing()},${map.getPitch()},${names.join()}`, t = performance.now();
    if (cam !== nameCam || nameAsked.size > 3000 || t - nameAt > 1000) { nameCam = cam; nameAsked = new globalThis.Map(); nameAt = t; }
    const key = q.map(Math.round).join();
    let hit = nameAsked.get(key);
    if (hit === undefined) { hit = map.queryRenderedFeatures([[q[0], q[1]], [q[2], q[3]]], { layers: names }).length > 0; nameAsked.set(key, hit); }
    return hit;
  }
  // (forgotten when the map takes in tiles or a style: a name not there yet was answered "none" just after a jump, and a
  // label that came then stayed on the name; found 2026-12-02 comparing with the map's own labels, Stockholm zoom 11)
  // (not for the page's own lines and trains: Rewind's picked train's line was sent in every frame and threw them away)
  map.on('data', (e) => { if (nameAsked.size && (e.dataType === 'style' || !e.sourceId || NAME_SOURCES.has(e.sourceId))) nameAsked = new globalThis.Map(); });
  function placePastLabels() {
    const z = map.getZoom();
    if (!isReady || !pastPage() || labelsOnPage() || z < 6 || !map.getLayer('train-dots')) {
      if (pastEls.size) { pastBox.replaceChildren(); pastEls.clear(); }
      pastHold.groups = []; pastHold.close.clear(); pastShown = new Set();
      return;
    }
    const { clientWidth: W, clientHeight: H } = box;
    // The drops where they were just drawn (src/dots-gl.js), those on the screen.
    const pts = [], byId = new globalThis.Map();
    for (const [, q] of dotLayer.placed()) {
      const pr = q.f.properties;
      if (pr.id === selected || byId.has(pr.id) || q.x < -8 || q.y < -8 || q.x > W + 8 || q.y > H + 8) continue;
      const p = { id: pr.id, x: q.x, y: q.y, pr, num: Number(pr.num) || 0 };
      byId.set(p.id, p);
      pts.push(p);
    }
    // Groups: those of the frame before while their trains stay within 1.5 × the radius of their middle; the rest in
    // train-number order, each with the trains within the radius not in a group yet.
    const now = performance.now();
    const middle = g => [g.reduce((s, p) => s + p.x, 0) / g.length, g.reduce((s, p) => s + p.y, 0) / g.length];
    // (a label that has just come stays as it is: a group isn't parted, nor a train's own label taken into one)
    const staying = key => pastShown.has(key) && now - (pastShownSince.get(key) ?? 0) < LABEL_STAY_MS;
    const groups = holdGroups(pts, LABEL_GROUP_PX, pastHold, staying, now, (a, b) => a.num - b.num || (a.id < b.id ? -1 : 1), true);
    // The labels: those shown in the frame before first, then a group before a train, then by train number.
    const labels = groups.map((g) => {
      const one = g.length === 1, [x, y] = one ? [g[0].x, g[0].y] : middle(g), pr = g[0].pr;
      const text = one ? `${pr.num ?? ''}${pr.mins ? ` ${pr.mins}` : ''}${pr.rest ?? ''}` : `${g.length}${t('nTrains')}`;
      return { key: labelKeyOf(g), ids: g.map(p => p.id), one, x, y, text, pr,
        num: one ? g[0].num : -1, w: pastWidth(text) + 4 };
    });
    labels.sort((a, b) => (pastShown.has(b.key) - pastShown.has(a.key)) || a.num - b.num || (a.key < b.key ? -1 : 1));
    const names = ['station-names', 'route-names'].filter((id) => { const l = map.getLayer(id); return l && !l.isHidden(z); });
    const places = placesYield ? PLACE_LAYERS.filter((id) => { const l = map.getLayer(id); return l && !l.isHidden(z); }) : [];
    const placed = [], shown = new Set(), free = new Set();
    for (const L of labels) {
      const was = pastShown.has(L.key), spare = was ? -PAST_TOUCH_PX : PAST_SPARE_PX;
      const b = { l: L.x - L.w / 2, r: L.x + L.w / 2, t: L.y + PAST_DY - 2, b: L.y + PAST_DY + 15 };
      if (b.r < 0 || b.l > W || b.b < 0 || b.t > H) continue;
      const stays = staying(L.key);   // (just come: it stays a moment)
      if (!stays && placed.some(o => o.l < b.r + spare && b.l - spare < o.r && o.t < b.b + spare && b.t - spare < o.b)) continue;
      // (where the station names are the page's, by their boxes; else the map's, asked; placesYield: the towns' too)
      const q = [b.l - spare, b.t - spare, b.r + spare, b.b + spare];
      if (!stays && ((nameEls.size ? nameBoxes.some(o => o.l < b.r + spare && b.l - spare < o.r && o.t < b.b + spare && b.t - spare < o.bt)
        : names.length && onName(q, names)) || (places.length && onName(q, places)))) continue;
      if (!was) {   // (room now: it comes once it has had room for LABEL_APPEAR_MS)
        free.add(L.key);
        if (!pastFreeSince.has(L.key)) pastFreeSince.set(L.key, now);
        if (now - pastFreeSince.get(L.key) < LABEL_APPEAR_MS) { placed.push(b); continue; }   // (its room kept for it meanwhile)
      }
      placed.push(b);
      shown.add(L.key);
      if (!was) pastShownSince.set(L.key, now);
      let n = pastEls.get(L.key);
      if (!n) { n = { el: document.createElement('div'), text: null }; pastBox.appendChild(n.el); pastEls.set(L.key, n); }
      n.ids = L.ids;
      // (by its look, not only its words: a train going grey keeps its words, and colour-blind mode changes the colours;
      // the review of 2026-12-02)
      const look = L.one ? `${L.text}|${L.pr.stale}|${L.pr.late}|${dark}|${settings.colourBlind}` : L.text;
      if (n.text !== look) {
        n.text = look;
        if (L.one) {
          const pr = L.pr, T = tagSet(dark, settings.colourBlind), colour = (T[pr.late] ?? T.unknown)[1];
          n.el.className = `past-label${pr.stale === true || pr.stale === 'true' ? ' stale' : ''}`;
          const minutes = Object.assign(document.createElement('span'), { textContent: String(pr.mins ?? '') });
          minutes.style.color = colour;
          n.el.replaceChildren(String(pr.num ?? ''), ...(pr.mins ? [' ', minutes] : []), ...(pr.rest ? [String(pr.rest)] : []));
        } else {
          n.el.className = 'past-label group';
          n.el.textContent = L.text;
        }
      }
      n.el.style.transform = `translate(${L.x.toFixed(1)}px, ${(L.y + PAST_DY).toFixed(1)}px) translateX(-50%)`;
    }
    for (const [key, n] of pastEls) if (!shown.has(key)) { n.el.remove(); pastEls.delete(key); }
    for (const key of pastFreeSince.keys()) if (!free.has(key) || shown.has(key)) pastFreeSince.delete(key);
    for (const key of pastShownSince.keys()) if (!shown.has(key)) pastShownSince.delete(key);
    pastShown = shown;
    // (labels still settling, one waiting for its time to come, trains about to share one, one just come: placed again at
    // the page's frame's end (drawTrains), also while the map stands still, Rewind paused, until they have; until
    // 2026-12-02 the map was drawn again for it, and playing one was always waiting: the map drawn in every frame)
    if (pastFreeSince.size || pastHold.close.size || [...shown].some(staying)) labelsSettling = true;
  }
  // Rewind's label further out under a point of the map, with 3 px to spare, or null.
  function pastLabelAt(pt) {
    if (!pastEls.size) return null;
    const c = box.getBoundingClientRect(), x = pt.x + c.left, y = pt.y + c.top;
    for (const n of pastEls.values()) {
      const r = n.el.getBoundingClientRect();
      if (x >= r.left - 3 && x <= r.right + 3 && y >= r.top - 3 && y <= r.bottom + 3) return n;
    }
    return null;
  }

  // ---- Following a train ----
  // The followed train is held at a point on the screen, its focus: at first the middle of the map above the panel,
  // after a drag wherever the drag left it. The room kept free for the panel (the camera's padding) is no longer
  // changed for this: in a tilted view a change of it changes the perspective, so the whole map jumped when a drag
  // was let go (Max, 2026-11-13 evening: "snaps into a slightly different position after letting go", "snaps and
  // turns"; measured at 55° tilt: the size round the train jumped 29 % in one frame; flat, nothing moved).
  let pastLabelsOn = false;   // (Rewind open: pastLabels)
  // (the dev page only: the labels drawn by the map again, the same moment both ways for a picture or a check)
  let pastPageOff = false;
  // (a question for Max, 2026-12-02: the base map's town names under the page's labels. placesYield: a label is left out
  // where a town's name is, as where a station's is; the dev page's window.__placesYield(on), off until he chooses)
  const PLACE_LAYERS = ['place_other', 'place_suburb', 'place_village', 'place_town', 'place_city', 'place_city_large'];
  let placesYield = false;
  if (import.meta.env.DEV) window.__placesYield = (on) => { placesYield = on; nameAsked = new globalThis.Map(); refreshPast(); };
  // The trains' labels further out are the page's own (placePastLabels), live too since 2026-12-02 (Max: "1" of the speed
  // pass): the map's own train-labels lay over the drops, so the map was drawn again for every moving train at middle
  // zoom, and their groups went through its worker; Rewind's since earlier the same day.
  const pastPage = () => !pastPageOff;
  if (import.meta.env.DEV) window.__pastPage = (on) => { pastPageOff = !on; refreshPast(); };
  function refreshPast() {
    if (map.getLayer('train-labels')) map.setLayoutProperty('train-labels', 'visibility', labelsOnPage() || pastPage() ? 'none' : 'visible');
    groupsStale = true;
    map.triggerRepaint();
  }
  function sendGroups(fc) {
    data['train-groups'] = fc;
    map.getSource('train-groups')?.setData(fc);
  }
  // The labels' groups from the trains given (the selected one left out), with only what the labels read.
  const GROUPS_FROM_Z = 5;   // (the labels show from zoom 6: train-labels' minzoom)
  let groupsHeld = null, lastGroupsFrom = null;   // what the groups were last sent from (id -> feature); the trains last given
  const LABEL_KEYS = ['num', 'mins', 'rest', 'late', 'stale'];
  function sendGroupsOf(geojson) {
    groupsFor = selected;
    groupsStale = false;
    groupsHeld = new globalThis.Map(geojson.features.map(f => [f.properties.id, f]));
    const slim = [];
    for (const f of geojson.features) {
      const p = f.properties;
      if (p.id === selected) continue;
      slim.push({ type: 'Feature', geometry: f.geometry, properties: { id: p.id, num: p.num, mins: p.mins, rest: p.rest, late: p.late, stale: p.stale } });
    }
    sendGroups({ type: 'FeatureCollection', features: slim });
  }
  // Has a label changed since the groups were sent: a train moved a quarter pixel, changed its words or colour, came or went?
  function labelsMoved(geojson) {
    if (!groupsHeld || groupsHeld.size !== geojson.features.length) return true;
    const quarterPx = 0.25 * metresPerPx();
    for (const f of geojson.features) {
      const was = groupsHeld.get(f.properties.id);
      if (!was) return true;
      const [lon, lat] = f.geometry.coordinates, [lon0, lat0] = was.geometry.coordinates;
      if (Math.hypot((lon - lon0) * Math.cos(lat * Math.PI / 180), lat - lat0) * 111195 >= quarterPx) return true;
      for (const k of LABEL_KEYS) if (f.properties[k] !== was.properties[k]) return true;
    }
    return false;
  }
  // (the zoom passing 5 from further out with the groups held back: sent at once, the camera still moving)
  function groupsAtZoom() {
    if ((groupsStale || groupsFor !== selected) && lastGroupsFrom && isReady && !labelsOnPage() && !pastPage() && map.getZoom() >= GROUPS_FROM_Z) sendGroupsOf(lastGroupsFrom);
  }
  let following = null;       // { getPlace, onEnd, locked, focus: { x, y }, place }
  let rideStop = null;        // a ride under way (ride below): stops it
  if (import.meta.env.DEV) window.__followFocus = () => following?.focus ?? null;   // for tools/follow-check.mjs
  const pointers = new Set(); // fingers (or the mouse button) down on the map
  const box = map.getContainer();
  box.addEventListener('pointerdown', e => pointers.add(e.pointerId), true);
  for (const type of ['pointerup', 'pointercancel'])
    window.addEventListener(type, e => pointers.delete(e.pointerId), true);
  window.addEventListener('blur', () => pointers.clear());   // a release outside the window is never seen
  // The card (a train's panel, a board) covers up to 45 % of the screen's bottom, from the left, at most 420 px wide
  // (src/css/tokens.css --sheet-w, 10 px from the edges: --sheet-inset; src/layout.js sheetGeometry, read once). Worked out
  // from the window's size, kept from the last resize: reading the page's own sizes here
  // made the browser lay the page out again, 21 ms on the first frame after a tap (measured 2026-11-15).
  let size = { w: box.clientWidth, h: box.clientHeight };
  // A new size (the phone's keyboard closing, a turned phone, a resized window): a followed train still held where it
  // was put at first (not dragged elsewhere) is held at the new size's place for it (Max, 2026-11-15: a train picked in
  // the search, with the keyboard still up, stayed too high once the keyboard had gone).
  map.on('resize', () => {
    size = { w: box.clientWidth, h: box.clientHeight };
    if (following && !following.moved) { following.focus = defaultFocus(); following.locked = false; }
  });
  const gap = () => sheetGeometry().inset;
  const cardRight = () => gap() + Math.min(sheetGeometry().width, size.w - 2 * gap());
  // The one sheet (src/stack.js, 2026-11-22): the map's free part is above it (a phone) or beside and above it (a
  // wider screen, where it floats at the bottom left). sheetH: its resting height (at most half: setSheet). TOP: the
  // live mark at the top; nothing else covers the map's top since the top bar went.
  let sheetH = Math.round(size.h * 0.12);
  const TOP = 48;
  // On a phone (under 600 px wide; src/css/sheet.css) the card is a sheet at the bottom, at most 45 % high; wider, it hangs
  // at the left under the search bar (Max, 2026-11-15: "on pc it should slide or expand from the top"), as tall as it
  // needs, so the free map is to its right.
  const narrow = () => !isWide();
  // Does the card reach the screen's middle, or leave it free?
  const cardInMiddle = () => cardRight() + 40 > size.w / 2;
  // The sheet's top edge, with a margin.
  const sheetTop = () => size.h - sheetH - (narrow() ? 0 : gap());
  const panelTop = () => sheetTop() - 20;
  // A wide screen's sheet raised past a third of the screen: the free map is beside it, not above it.
  const sheetSide = () => !narrow() && sheetH > size.h * 0.34;
  // Where a train is held: the middle of the free map, above the sheet (Max, 2026-11-15: "the default set position
  // for following does not have the train centered in view"), beside it on a wide screen when it is raised.
  // (a computer's sheet hangs from the top left since 2026-11-23: the free map is beside and under it, its middle the
  // same whatever the sheet's height, so a card that fits itself or opens its chooser moves nothing; Max, 2026-11-24:
  // "clicking a train jitters the map")
  const defaultFocus = () => (!narrow() ? { x: cardInMiddle() ? (cardRight() + size.w) / 2 : size.w / 2, y: size.h / 2 }
    : { x: size.w / 2, y: Math.round((TOP + sheetTop()) / 2) });
  // Is a screen point behind the sheet? (a computer: the box at the top left)
  const behindCard = (at, margin = 0) => (narrow() ? at.y > sheetTop() - margin : at.x < cardRight() + margin && at.y < gap() + sheetH + margin);
  // How far (in screen pixels) a place is from the point the train is held at.
  const offFocus = (p) => {
    const at = map.project([p.lon, p.lat]);
    return Math.hypot(at.x - following.focus.x, at.y - following.focus.y);
  };
  // The camera's middle that puts a place ({ lon, lat }) at a screen point, for a camera (MapLibre 6's own camera
  // state, not a public call; maplibre-gl is pinned).
  function centreHolding(place, point, tr = map._camera.transform) {
    const t = tr.clone();
    t.setLocationAtPoint(new LngLat(place.lon, place.lat), new Point(point.x, point.y));
    return t.center;
  }
  // Flights the page starts itself (to a station, a whole route): left alone, like a drag and its fling.
  let flying = false;
  // Holding on: every change of the camera (a wheel zoom, a turn, the + and − buttons, the zoom slider,
  // the arrow keys) is corrected before it is drawn so the followed train stays exactly on its focus. (Zooms and
  // turns go round the screen's middle, not the focus; this puts the train back in the same frame.)
  // MapLibre's own hook for this (set only while following): it is handed each camera about to be drawn.
  const holding = () => following?.locked && following.place && !flying && !dragged && !map.dragPan.isActive();
  // A flight to the followed train (a train picked in the search) aims, frame by frame, at where the train is now
  // rather than where it was when it was picked: shifted by how far it has moved since (Max, 2026-11-13 evening: "it
  // sort of misses the train a bit, then camera snaps to the correct view after a beat").
  let chase = null;   // { lon, lat }: where the train was when the flight started
  const holdTrain = (next) => {
    if (flying && chase && following?.place) {
      const c = next.center;
      return { center: new LngLat(c.lng + following.place.lon - chase.lon, c.lat + following.place.lat - chase.lat) };
    }
    return holding() ? { center: centreHolding(following.place, following.focus, next) } : {};
  };
  const landed = () => { flying = false; chase = null; };
  // While following, the wheel zooms around the train rather than around the pointer. A two-finger pinch always zooms
  // around the fingers and moves with them, and re-frames the followed train like a drag (below; Max, 2026-11-30:
  // "Before the pinch and zoom behavior was that it zoomed relative to where you put your fingers. Also you could pan
  // while in this mode", and yes to keeping the follow; until then the pinch zoomed around the train too).
  function zoomAroundCenter(on) {
    // The wheel's enable() does nothing when it is already on (so the option was never taken): off first.
    map.scrollZoom.disable();
    map.scrollZoom.enable(on ? { around: 'center' } : undefined);
  }
  // The right mouse button's turning: round the pointer, or while following round the screen's middle (the camera
  // update hook keeps the train on its focus, so it turns round the train).
  function followRotation(on) {
    map.dragRotate.disable();
    map.dragRotate.enable(on ? { around: 'center' } : { around: 'pointer' });
  }
  // why, told to onEnd: 'lost' (no place for it any more) or 'away' (the user took the camera elsewhere: dragged it off
  // the screen, My location); Rewind keeps its picked train on 'away' (src/day.js)
  function stopFollowing(tell = true, why = 'lost') {
    const end = following?.onEnd;
    following = null;
    zoomAroundCenter(false);
    followRotation(false);
    map.setTransformCameraUpdate(null);
    if (tell) end?.(why);
  }
  // A drag while following re-frames it: where the train is on the screen when the map comes to rest becomes its
  // focus (Max, 2026-11-13: "when clicking, dragging, then releasing - that should be the new center for the follow
  // ... so that you can reframe how you want it stuck"). Dragging doesn't stop following; a single tap on the map
  // closes the train (main.js). Kept on the screen and above the panel. Nothing else moves when it is let go.
  // Dragged away, off the screen or behind the panel, the train is let go (Max, 2026-11-13 evening: "if you drag too
  // far from the train it should let it go. Especially if it is off screen"): the camera stops following it, but it
  // stays chosen with its card open, "Follow" in the card follows again (Max, 2026-11-14: "Remove the automatic
  // deselect of a train when scrolling too far away"; until then it was closed). LET_GO_PX: how far past the edge
  // its middle must be (0: just past it).
  const LET_GO_PX = 0;
  const GLIDE_MS = 600;   // a tapped train is brought to its place on the screen in this time
  const SETTLE_MAX_MS = 700;
  let dragged = false;
  map.on('dragstart', () => { dragged = true; });
  // A pinch or two-finger turn counts as a drag: the camera leaves the train to the fingers, and where it is when they
  // lift becomes its spot. (Two fingers down: a double tap's zoom, one finger, still zooms around the train.)
  for (const type of ['zoomstart', 'rotatestart']) map.on(type, (e) => { if (e.originalEvent && pointers.size > 1) dragged = true; });
  // A mouse press on the map always moves the map: a text selection left on the page is cleared first (a press on
  // selected content dragged the selection as a ghost picture instead; Max's PC, 2026-11-23), and the browser's own
  // drag of a picture or link never starts there.
  map.getContainer().addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse') return;
    const sel = getSelection();
    if (sel && !sel.isCollapsed) sel.removeAllRanges();
  }, true);
  map.getContainer().addEventListener('dragstart', e => e.preventDefault(), true);
  map.on('moveend', () => {
    if (flying && !map._camera?.isEasing?.()) landed();
    if (!dragged || pointers.size) return;
    dragged = false;
    const p = following?.getPlace();
    if (!p) return;
    const { w, h } = size, at = map.project([p.lon, p.lat]);
    if (at.x < -LET_GO_PX || at.x > w + LET_GO_PX || at.y < -LET_GO_PX || at.y > h + LET_GO_PX || behindCard(at, -LET_GO_PX)) return stopFollowing(true, 'away');
    // Kept 30 px inside the edges, and 30 px clear of the card.
    const x0 = Math.max(30, Math.min(w - 30, at.x)), x = !sheetSide() ? x0 : Math.max(Math.min(w - 30, cardRight() + 30), x0);
    following.focus = { x, y: Math.max(TOP + 20, Math.min((behindCard({ x, y: h }, 30) ? panelTop() : h) - 30, at.y)) };
    following.moved = true;     // put there by a drag: kept when the screen's size changes
    following.locked = false;   // locks again at once, or glides back inside the edges
    following.glide = null;
  });
  // Put the camera's middle on a place without stopping a zoom or turn in progress: MapLibre's jumpTo stops every
  // gesture, so the camera used to keep still until a zoom had ended and then catch up (Max, 2026-11-13: "the
  // camera stops for a beat, then recenters"). This uses MapLibre 6's own camera (not a public call; maplibre-gl is
  // pinned): false when it isn't there, and the camera then waits as before.
  function centerDuringGesture(centre) {
    const camera = map._camera;
    if (typeof camera?.applyTransformChange !== 'function') return false;
    camera.applyTransformChange(tr => tr.setCenter(centre));
    map.triggerRepaint();
    return true;
  }

  const loaded = new Set();

  let isReady = false;
  let lastDrawnPlace = null;   // drawIfMoved
  // The trains moved close in, the camera kept still: drawn once, at the end of the page's frame (drawTrains, after the
  // open train, its ring's colour and Rewind's picked train are all in place), alone on their own canvas
  // (src/trains-3d.js drawAlone), the map left as it is, and the page's bubbles and names moved with them (as after a
  // map's frame). Not when a map frame is already on its way (the open route's progress colours, a dot send, Rewind's
  // trails): that frame draws the trains too, so both show the same moment. False: the map must draw.
  // trainsWanted: 'soon' (setTrains: the map's next frame, as before) or 'now' (drawIfMoved: in this frame).
  let trainsWanted = null;
  function drawAlone() {
    if (!('_frameRequest' in map) || map._frameRequest) return false;   // (MapLibre's own: maplibre-gl is pinned)
    if (modelsAt(map.getZoom())) {
      if (!layer3d?.drawAlone()) return false;
      placeNearLabels();
      return true;
    }
    // (the drops, src/dots-gl.js: and what follows them as after a map's frame)
    if (!dotLayer.drawAlone()) return false;
    placeNearLabels();
    placePastLabels();
    hoverFollowNow?.();
    return true;
  }
  let hoverFollowNow = null;   // (the hover's label kept on its train: set where the map's events are)
  let labelsSettling = false;  // the page's labels still settling (placeNearLabels, placePastLabels): placed again
  let selStale = false;        // the selected train is grey (its ring under the model is faded too)
  let selLate = 'unknown';     // its lateness: the ring's colour, zoomed in as zoomed out (Max, 2026-11-15)
  let lastTrainsSent = 0;      // setTrains
  // What the dots' source holds: id -> its feature as last sent (sendDots), or null (send them all next time).
  let dotsHeld = null;
  // The dots to the map. A full send makes the map rebuild every tile in view (12 at zoom 11, 24 times a second: most
  // of the page's work there; 2026-11-17). So when the camera keeps still and the dots are seen, only the trains that
  // moved a quarter of a pixel or more, turned half a degree, changed in any other way, came or went are sent, and
  // the map rebuilds only the tiles they are on. A train that moved less stays where it was sent until it moves
  // further (the same quarter pixel trainsEvery allows between refreshes). The models send all; so does a moving camera
  // in Rewind. Live (stillRule, src/frame.js) a moving camera sends as a still one since 2026-12-01: until then every
  // dot was sent again 30 times a second through each pan and zoom, at every zoom, and the map rebuilt every dot tile in
  // view each time while it was busiest drawing (Max's weaker phone, a Moto g54: "general low fps"; the test browser at
  // phone size, processor slowed 4 times: a pan far out 32 frames a second, 60 with no sends at all;
  // docs/look-and-screens.md "Where a weak phone's work goes").
  // Since 2026-12-02 the dots go to the page's own layer (src/dots-gl.js), drawn at the end of the page's frame
  // (drawTrains: alone on their own canvas where they can be, else by the map); the same rule decides what changed.
  function sendDots(geojson, stillRule = false) {
    if (!map.getLayer('train-dots')) return;
    const z = map.getZoom();
    if (!dotsHeld || (map.isMoving() && !stillRule) || modelsAt(z)) {
      dotLayer.set(geojson.features);
      dotsHeld = new globalThis.Map(geojson.features.map(f => [f.properties.id, f]));
      if (!modelsAt(z)) trainsWanted ??= 'soon';
      return 'whole';   // (all sent again: setTrains sends the labels' groups once the camera rests)
    }
    const quarterPx = 0.25 * 40075016.686 * Math.cos(map.getCenter().lat * Math.PI / 180) / (512 * 2 ** z);
    const add = [], seen = new Set();
    for (const f of geojson.features) {
      const id = f.properties.id, was = dotsHeld.get(id);
      seen.add(id);
      if (was && !dotMoved(was, f, quarterPx)) continue;
      add.push(f);
      dotsHeld.set(id, f);
    }
    const remove = [];
    for (const id of dotsHeld.keys()) if (!seen.has(id)) remove.push(id);
    for (const id of remove) dotsHeld.delete(id);
    if (add.length || remove.length) { dotLayer.set([...dotsHeld.values()]); trainsWanted ??= 'soon'; return true; }
    return false;
  }
  // Metres in a pixel at the view's middle.
  const metresPerPx = () => 40075016.686 * Math.cos(map.getCenter().lat * Math.PI / 180) / (512 * 2 ** map.getZoom());
  // Close in: would sendDots change anything (a dot moved a quarter pixel, changed, came or went)?
  function dotsChanged(geojson) {
    if (!dotsHeld || dotsHeld.size !== geojson.features.length) return true;
    const quarterPx = 0.25 * metresPerPx();
    return geojson.features.some((f) => { const was = dotsHeld.get(f.properties.id); return !was || dotMoved(was, f, quarterPx); });
  }
  // Close in: the trains as the map was last drawn for (setTrains), id -> feature; null: draw next time.
  let drawnHeld = null;
  let groupsFor;   // the selected train when the groups were last sent (setTrains)
  let groupsStale = false;   // dots sent while the camera moved, the groups not yet (setTrains)
  // Has a train in the view (or a fifth of it beyond, as the 3D layer takes them) moved a tenth of a pixel, turned a
  // fifth of a degree (the end of a long toy model moves about a tenth of a pixel), changed its words or colours,
  // come or gone, since the map was last drawn for them?
  function modelsChanged(geojson) {
    if (!drawnHeld) return true;
    const b = map.getBounds(), padLon = (b.getEast() - b.getWest()) * 0.2, padLat = (b.getNorth() - b.getSouth()) * 0.2;
    const w = b.getWest() - padLon, e = b.getEast() + padLon, s = b.getSouth() - padLat, n = b.getNorth() + padLat;
    const inView = ([lon, lat]) => lon >= w && lon <= e && lat >= s && lat <= n;
    const tenthPx = 0.1 * metresPerPx(), seen = new Set();
    for (const f of geojson.features) {
      if (!inView(f.geometry.coordinates)) continue;
      const id = f.properties.id, was = drawnHeld.get(id);
      seen.add(id);
      if (!was || dotMoved(was, f, tenthPx, 0.2)) return true;
    }
    for (const [id, f] of drawnHeld) if (!seen.has(id) && inView(f.geometry.coordinates)) return true;
    return false;
  }
  // Has a dot changed enough to be sent again? Its place by a quarter pixel (in metres), its heading by half a degree
  // (the tip of the largest arrow moves about a quarter pixel), or any other of its words or colours.
  function dotMoved(was, now, quarterPx, degrees = 0.5) {
    const [x0, y0] = was.geometry.coordinates, [x1, y1] = now.geometry.coordinates;
    const metres = Math.hypot((x1 - x0) * Math.cos(y0 * Math.PI / 180), y1 - y0) * 111319.5;
    if (metres >= quarterPx) return true;
    const a = was.properties, b = now.properties;
    if (Math.abs((((a.bearing ?? 0) - (b.bearing ?? 0)) % 360 + 540) % 360 - 180) >= degrees) return true;
    for (const k in b) if (k !== 'bearing' && a[k] !== b[k]) return true;
    for (const k in a) if (!(k in b)) return true;
    return false;
  }
  ready.then(() => { isReady = true; warmRoute(); });
  // The first route shown made the map prepare its drawing programs for the route's line and stop dots: about 75 ms,
  // in the middle of the camera's glide to the first train tapped (measured 2026-11-15). Done here instead, while the
  // start screen still covers the map: a short line and a stop dot drawn once, then taken away.
  function warmRoute() {
    const src = map.getSource('path');
    if (!src || data.path?.features?.length) return;
    const c = map.getCenter(), d = 0.002;
    src.setData({ type: 'FeatureCollection', features: [
      { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[c.lng - d, c.lat], [c.lng + d, c.lat]] } },
      { type: 'Feature', properties: { f: 0 }, geometry: { type: 'Point', coordinates: [c.lng, c.lat] } }] });
    const done = (e) => {
      if (e.sourceId !== 'path' || !e.isSourceLoaded) return;
      map.off('sourcedata', done);
      map.once('render', () => { if (!data.path?.features?.length) src.setData(data.path ?? empty()); });
    };
    map.on('sourcedata', done);
  }

  // The first view with only Sweden (Max, 2026-11-13: "the whole world shows first, then the Sweden mask kicks
  // in"; the cover is its own file and came about 0.4 s after the base map). Resolves once the base map, the cover
  // outside Sweden and the names left out abroad are all on screen; after FIRST_VIEW_MAX_MS whatever there is.
  const shown = new Promise((resolve) => {
    // (the look file not in yet: the start screen stays and says so, and the wait starts again once it is)
    const giveUp = setTimeout(() => {
      if (styleIn) { resolve(); return; }
      onStyleWait();
      map.once('styledata', () => setTimeout(resolve, FIRST_VIEW_MAX_MS));
    }, FIRST_VIEW_MAX_MS);
    const check = () => {
      let done = false;
      try {
        done = isReady && (namesFiltered || maskFailed) && map.isSourceLoaded('sweden-mask') && map.areTilesLoaded();
      } catch { done = false; }   // the cover's source isn't there yet
      if (!done) return;
      map.off('render', check);
      map.off('idle', check);
      clearTimeout(giveUp);
      map.once('render', () => resolve());   // one more frame, so what was just loaded has been drawn
      map.triggerRepaint();
    };
    map.on('render', check);
    map.on('idle', check);
  });
  // The 3D code: 3 s after the first view, or at once when the view is (or comes) near the models' zoom.
  const near3d = () => { if (map.getZoom() >= modelZoom() - 2) load3d(); };
  ready.then(near3d);
  map.on('zoom', near3d);
  shown.then(() => setTimeout(load3d, LOAD_3D_AFTER_MS));

  // Show the whole of a box ([[west, south], [east, north]]) in the map left free by the panel or card
  // (a train's path; a disruption's stretches: Max, 2026-11-16, "Show everything").
  // The box round [[lon, lat]]: [[west, south], [east, north]].
  const boxOf = (pts) => {
    const lons = pts.map(c => c[0]), lats = pts.map(c => c[1]);
    return [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]];
  };
  async function fitBox(bounds) {
    await ready;
    const h = map.getContainer().clientHeight;
    flying = true;
    map.fitBounds(bounds,
      // (a computer: the card at the top left; in a window under ~560 px the card's room left too little or none, and the
      // fit did nothing at all; the code review of 2026-11-28)
      { padding: !narrow() ? { top: TOP + 20, bottom: 30, left: Math.max(30, Math.min(cardRight() + 30, size.w - 200)), right: 80 }
        : { top: TOP + 20, bottom: Math.min(h - TOP - 80, sheetH + 30), left: 30, right: narrow() ? 60 : 80 },
        duration: 1000, maxZoom: 13 });
  }

  let swapAgain = 0;   // (applySettings: the other base map asked again while it doesn't come)
  // Rewind's line (setTrail), kept so it is put back after a look change: it wasn't one of our layers, so it stayed under
  // the sea's cover and the rails, in its old colour; the code review of 2026-11-28.
  let trailNow = null;
  // (since 2026-12-02 drawn with the drops, src/dots-gl.js: the whole trip went to the map's worker in every frame it
  // played; Max, "3")
  function putTrail() {
    if (!isReady) return;
    dotLayer.setTrail(trailNow);
    if (modelsAt(map.getZoom())) map.triggerRepaint(); else trainsWanted ??= 'soon';
  }

  return {
    ready,
    shown,
    // The station a tap at this point of the map would open (its name close in, else its dot from zoom 9), or null
    // (Peek, 2026-11-23: the same stations a tap finds). x, y: in the map's box.
    stationAt(x, y) {
      // (not map.loaded(): it is false while a paint changes, e.g. the labels hidden by a held press, and a peek then found
      // nothing; 2026-11-25)
      if (!map.getLayer('station-dots')) return null;
      const pt = { x, y }, named = stationNameAt(pt);
      if (named && !isAbroad(named)) return named;
      if (map.getZoom() < 9) return null;
      const sp = 14, d = f => { const p = map.project(f.geometry.coordinates); return Math.hypot(p.x - x, p.y - y); };
      const st = map.queryRenderedFeatures([[x - sp, y - sp], [x + sp, y + sp]], { layers: ['station-dots', 'station-names'].filter(l => map.getLayer(l)) })
        .filter(f => f.properties.sig && !isAbroad(f.properties.sig, { country: f.properties.country || undefined }))
        .reduce((best, f) => (!best || d(f) < d(best) ? f : best), null);
      return st?.properties.sig ?? null;
    },
    // A flight to a place at exactly this zoom (the shop window's tour), held above the sheet like goTo. Resolves when there.
    fly(place, zoom, ms = 2600) {
      return ready.then(() => new Promise((resolve) => {
        if (following) stopFollowing(false);
        const still = reduceMotion();
        map.once('moveend', () => resolve(true));
        const f = defaultFocus(), offset = [f.x - box.clientWidth / 2, f.y - box.clientHeight / 2];
        if (still) map.jumpTo({ center: [place.lon, place.lat], zoom });
        else map.flyTo({ center: [place.lon, place.lat], zoom, duration: ms, essential: true, offset });
      }));
    },
    // Each fix of My location (the button's, while it is on): fn({ lon, lat, accuracy }) ("You seem to be on", 2026-11-23).
    onLocation(fn) { locationListeners.push(fn); },
    viewText: () => viewText(map),   // the view now, zoom/lat/lon[/bearing[/tilt]] (for the bug report's link)
    // How long between two refreshes of the dots and labels (ms): the time the fastest train takes to move a quarter
    // of a pixel at this zoom, at least 33 ms (30 a second) and at most a second. Far out a train needs many seconds
    // to move one pixel (at the opening view about 20), and the 30 refreshes a second it got showed nothing new.
    // Always 33 ms while the map itself moves (a drag, a zoom, a flight) and where the models show. (From one zoom step
    // before the models it used to be 33 ms too: at zoom 11 the dots were rebuilt 24 times a second for movements of a
    // tenth of a pixel, and the map was drawn ~55 times a second; 2026-11-17.)
    // following: the camera follows a train among the models, so the map is drawn in every frame anyway; the others
    // are then moved on as soon as the fastest could have gone half a pixel (every frame from about zoom 16).
    // stillRule (the live map, src/frame.js, since 2026-12-01): a moving map keeps the still map's pace where the dots
    // show (a pan moves no train on the map: the 30 refreshes a second it got showed nothing new either); while the
    // zoom changes at most ZOOMING_MS apart, so a dot sent for a quarter pixel further out is sent again before the
    // zoom has made that a whole pixel. Rewind keeps the 33 ms.
    trainsEvery(following = false, stillRule = false) {
      const z = map.getZoom();
      const metresPerPx = 40075016.686 * Math.cos(map.getCenter().lat * Math.PI / 180) / (512 * 2 ** z);
      if (following && modelsAt(z)) return Math.min(33, 1000 * 0.5 * metresPerPx / FASTEST_MS);
      if (modelsAt(z) || (map.isMoving() && !stillRule)) return 33;
      const still = Math.max(33, Math.min(1000, 1000 * 0.25 * metresPerPx / FASTEST_MS));
      return map.isZooming() ? Math.min(still, ZOOMING_MS) : still;
    },
    // Is a place in the view, or within half a view's width or height outside it? (lon, lat) -> true / false.
    // Only those trains are given to setTrains: the margin is far more than a train or the map moves between two
    // refreshes, and the groups (40 px) never reach across it.
    nearView() {
      const b = map.getBounds();
      const padLon = (b.getEast() - b.getWest()) * 0.5, padLat = (b.getNorth() - b.getSouth()) * 0.5;
      const w = b.getWest() - padLon, e = b.getEast() + padLon, s = b.getSouth() - padLat, n = b.getNorth() + padLat;
      const near = (lon, lat) => lon >= w && lon <= e && lat >= s && lat <= n;
      near.box = { w, e, s, n };   // (src/day-trains.js at: trains wholly outside it not worked out)
      return near;
    },
    // Called 30 times a second with the trains in and near the view, where they are now.
    // Rewind's far-out labels (Max, 2026-11-30: "When zoomed out in rewind, the labels pop and teleport A LOT. They go back
    // and forth and jitter"): the trains move 60-600 times as fast and are sent 30 times a second, and each time every
    // label looked again for a free side of its train and the map left out whichever collided: ~100 labels a second came
    // or went at ×600 (tools/rewind-probe.mjs --labels). In Rewind each label keeps its side, under its train, and of two
    // that collide the same one always wins (the lower train number): the layer's own look since (train-labels). Since
    // 2026-12-02 the page draws Rewind's labels further out itself (placePastLabels; Max: "all the labels är suuuuper
    // stuttery"): the map's are hidden there and their groups not sent; back to live they are sent again once it rests.
    pastLabels(on) {
      if (pastLabelsOn === on) return;
      pastLabelsOn = on;
      refreshPast();
    },
    setTrains(geojson, { stillRule = false } = {}) {
      nearProps = new globalThis.Map(geojson.features.map(f => [f.properties.id, f.properties]));   // the close-in labels' words
      if (!isReady) return;
      const t = performance.now();
      if (modelsAt(map.getZoom())) {
        // Close in the models and their bubbles are drawn again only when one in view moved a tenth of a pixel,
        // turned, changed or came or went (a moving camera draws the map anyway). Until 2026-11-19 the map was drawn
        // 30 times a second here even with every train in view standing (Codex's beta review point 9).
        if (map.isMoving() || modelsChanged(geojson)) {
          drawnHeld = new globalThis.Map(geojson.features.map(f => [f.properties.id, f]));
          // (a still camera: at the frame's end, drawTrains, alone on their own canvas where they can be)
          if (map.isMoving()) map.triggerRepaint();
          else trainsWanted ??= 'soon';
        }
        // The dots are unseen here; they only help a tap find a train: sent twice a second, and only when one changed
        // (every send makes the map draw again).
        if (t - lastTrainsSent >= 500) {
          lastTrainsSent = t;
          if (dotsChanged(geojson)) sendDots(geojson);
        }
        return;
      }
      drawnHeld = null;
      lastTrainsSent = t;
      const sent = sendDots(geojson, stillRule);
      // Dots sent while the camera moved: the groups follow once it rests. Until 2026-11-23 they waited for a dot to
      // move: a saved trip lit only its standing train while the map glided to it, and every other train's number
      // and "2 trains" stayed on the map (Max's note 12). (Also the few dots a moving camera sends by the still rule.)
      const moving = map.isMoving();
      if (sent === 'whole' || (sent && moving)) groupsStale = true;
      // The map's labels and their "3 trains" groups (hidden where the labels are the page's bubbles: then they
      // needn't be worked out). A group source rebuilds every tile in view on any change, so it is sent only when a
      // dot was (a train moved a quarter pixel, changed, came or went) or the selected train changed (2026-11-19).
      // (not in Rewind: its labels further out are the page's, placePastLabels; until 2026-12-02 the groups were sent
      // there at most every 200 ms and the labels trailed and hopped)
      // (since 2026-12-02 only when something a label shows changed: its place by a quarter pixel, its words or colour, a
      // train came or went (a turn, the night or the company alone no longer count), cut down to what the labels read;
      // and not where they aren't shown, below zoom 5: sent once the zoom passes it, also mid-zoom, groupsAtZoom)
      lastGroupsFrom = geojson;
      if (sent && sent !== 'whole' && !groupsStale && groupsFor === selected && !labelsMoved(geojson)) return;
      if (sent === 'whole' || sent) groupsStale = groupsStale || sent === 'whole' || labelsMoved(geojson);
      if (!labelsOnPage() && !pastPage() && map.getZoom() >= GROUPS_FROM_Z && ((groupsStale && !moving) || groupsFor !== selected)) sendGroupsOf(geojson);
    },
    // Follow a train: hold it in the middle of the view above the train panel (which covers up to 45 % of the
    // screen's bottom). getPlace() -> { lon, lat } where the train is drawn now, or null when it is gone.
    // Zoom, turn and tilt stay the user's; a drag moves the point the train is held at (above). onEnd() is called
    // when following stops by itself: the train is gone, or a drag took it off the screen or behind the panel (above).
    // jumpFar: a train off the screen is jumped to, not glided to (Rewind's picked train).
    async follow(getPlace, onEnd, { jumpFar = false } = {}) {
      await ready;
      dragged = false;
      following = { getPlace, onEnd, jumpFar, locked: false, focus: defaultFocus(), moved: false, place: null, glide: null, since: performance.now() };
      zoomAroundCenter(true);
      followRotation(true);
      map.setTransformCameraUpdate(holdTrain);
    },
    unfollow() { following = null; zoomAroundCenter(false); followRotation(false); map.setTransformCameraUpdate(null); },
    // The sheet came to rest at this height (src/stack.js; at most its half height): the free map is above it. A
    // followed train not dragged elsewhere glides to the new free middle (A's sheet, 2026-11-22).
    // Only when the sheet would now cover where the train is held (Max, 2026-11-24: the card's "till …" chooser "jumps
    // the map around. Jittery. Should not change map at all").
    setSheet(h) {
      if (Math.abs(h - sheetH) < 1) return;
      sheetH = h;
      // (and while a train is still being opened, its first 1.5 s: it settles into the free middle once)
      if (following && !following.moved && (behindCard(following.focus, 40) || performance.now() - following.since < 1500)) { following.focus = defaultFocus(); following.locked = false; }
    },
    // The camera rides the rails (Max's pick A, 2026-11-22: between a train and a station on its route, instead of a
    // jump): along these places ({ lon, lat }, in order), ending on the last at zoom z, held where defaultFocus is
    // (above the sheet). It starts and ends slowly; a long way lifts the camera so the line is seen passing under it.
    // A finger on the map, or another ride, stops it. With "reduce motion" it jumps. Resolves when it is there (true)
    // or was stopped (false).
    ride(points, z1) {
      return ready.then(() => new Promise((resolve) => {
        rideStop?.(false);
        if (!points?.length) { resolve(false); return; }
        if (following) stopFollowing(false);
        const mx = lon => (lon + 180) / 360, my = lat => (1 - Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) / Math.PI) / 2;
        const unx = X => X * 360 - 180, uny = Y => Math.atan(Math.sinh(Math.PI * (1 - 2 * Y))) * 180 / Math.PI;
        const P = points.map(q => [mx(q.lon), my(q.lat)]), cum = [0];
        for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
        const total = cum[cum.length - 1], z0 = map.getZoom(), f = defaultFocus();
        // the place shown at the focus, not the screen's middle: the centre is that much off it (flat, north up: exact;
        // turned, the offset turns with the map)
        const b = map.getBearing() * Math.PI / 180, dx = f.x - size.w / 2, dy = f.y - size.h / 2;
        // (screen up is the bearing's direction: turned by +bearing; it was turned the other way, right only north up or
        // south up, so on a turned map the station landed behind the sheet; the code review of 2026-11-28)
        const ox = dx * Math.cos(b) - dy * Math.sin(b), oy = dx * Math.sin(b) + dy * Math.cos(b);
        const centreAt = (X, Y, z) => { const k = 512 * 2 ** z; return [unx(X - ox / k), uny(Y - oy / k)]; };
        const px = total * 512 * 2 ** Math.min(z0, z1);
        const lift = Math.max(0, Math.min(4.4, Math.log2(px / (size.w * 1.3))));
        const still = reduceMotion();
        const ms = px < 40 ? 420 : Math.round(800 + 80 * lift), t0 = performance.now();
        const ease = u => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2);
        let raf = 0;
        const end = (ok) => { cancelAnimationFrame(raf); flying = false; rideStop = null; box.removeEventListener('pointerdown', byFinger, true); resolve(ok); };
        const byFinger = () => end(false);
        rideStop = end;
        box.addEventListener('pointerdown', byFinger, true);
        const last = P[P.length - 1];
        if (still || total === 0) { map.jumpTo({ center: centreAt(last[0], last[1], z1), zoom: z1 }); end(true); return; }
        flying = true;
        const step = () => {
          const u = Math.max(0, Math.min(1, (performance.now() - t0) / ms)), e = ease(u), L = total * e;
          let i = 1;
          while (i < cum.length - 1 && cum[i] < L) i++;
          const piece = cum[i] - cum[i - 1], g = piece ? (L - cum[i - 1]) / piece : 1;
          const z = Math.max(3.8, z0 + (z1 - z0) * e - lift * Math.sin(Math.PI * u));
          map.jumpTo({ center: centreAt(P[i - 1][0] + (P[i][0] - P[i - 1][0]) * g, P[i - 1][1] + (P[i][1] - P[i - 1][1]) * g, z), zoom: z });
          if (u < 1) raf = requestAnimationFrame(step); else end(true);
        };
        raf = requestAnimationFrame(step);
      }));
    },
    get riding() { return Boolean(rideStop); },
    // Where this phone is while My location is on ({ lon, lat }), else null.
    get location() { return here; },
    // A short note on the map, for 5 s (also: why My location isn't there).
    note: text => showNote(text),
    // The camera's middle and zoom now ({ lon, lat, z }).
    camera() { const c = map.getCenter(); return { lon: c.lng, lat: c.lat, z: map.getZoom() }; },
    get following() { return Boolean(following); },
    // Is the map itself moving (a drag, a zoom, a flight, the camera following a train)?
    get moving() { return map.isMoving(); },
    // How many times the map and the trains were drawn so far, and whether the trains have their own canvas now (the
    // frame meter, src/meter.js).
    drawCounts() { return { map: mapDraws, trains: (layer3d?.drawCount() ?? 0) + dotLayer.drawCount(), light: Boolean(layer3d?.onOwn() || dotLayer.onOwn()) }; },
    // Resolves once the camera has come to the followed train (or follows none, or after SETTLE_MAX_MS): heavy work
    // for a tapped train (its route) waits for it, so the glide isn't held up (Max, 2026-11-15: "very jerky").
    whenSettled() {
      const t0 = performance.now();
      return new Promise((resolve) => {
        const check = () => (!following || following.locked || performance.now() - t0 > SETTLE_MAX_MS ? resolve() : requestAnimationFrame(check));
        check();
      });
    },
    // Whether trains are drawn as models at the zoom shown now.
    get modelsShown() { return modelsAt(map.getZoom()); },
    get zoom() { return map.getZoom(); },
    // Called every drawing frame: move the camera along with the followed train.
    tick(now) {
      stepSlide(performance.now());   // a route stretch sliding to its new place (setPath)
      if (!following || !isReady) return;
      const p = following.getPlace();
      if (!p) return stopFollowing();
      following.place = p;
      if (flying && !map.isMoving()) landed();   // a flight that ended without a moveend
      // A drag (one finger or the mouse moving the map) or a pinch, its fling and the page's own flights are left
      // alone. A zoom or turn in progress (a wheel, the compass, the + and − buttons) isn't stopped: the camera keeps
      // on the train during it.
      if (dragged || flying || (map.dragPan.isActive() && pointers.size < 2)) { following.locked = false; following.glide = null; return; }
      const busy = pointers.size > 0 || map.isMoving();
      const moveTo = (centre) => {
        if (!busy) map.jumpTo({ center: centre });
        else if (!centerDuringGesture(centre)) following.locked = false;
      };
      const off = offFocus(p);
      if (following.locked && off < 0.05) return;   // already there: moving the camera would only draw the map again
      const target = centreHolding(p, following.focus);
      if (following.locked && off < 30) return moveTo(target);
      // Not on it yet (just tapped, a drag left it outside the edges, or the train jumped): the camera glides there in
      // GLIDE_MS, starting and ending slowly (Max, 2026-11-15: "camera is very jerky"; it used to start at full speed,
      // up to 38 px in one frame), then stays locked on. The gap is kept against the moving train, so a fast train is
      // caught too (gliding towards where it was each frame, a train at 300 km/h stayed 8 px behind and never locked).
      following.locked = false;
      if (off < 1) { following.locked = true; following.glide = null; return moveTo(target); }
      // (Rewind's picked train off the screen, e.g. held at a first stop 90 km away: there at once, not half a second
      // of gliding over empty map; Max, 2026-11-29, "Glide when it is near; jump there at once when it is off the
      // screen". On the screen it glides as ever.)
      if (following.jumpFar && !following.glide) {
        const at = map.project([p.lon, p.lat]);
        if (at.x < 0 || at.y < 0 || at.x > box.clientWidth || at.y > box.clientHeight) { following.locked = true; return moveTo(target); }
      }
      if (!following.glide) {
        const c = map.getCenter();
        following.glide = { t0: now, lng: c.lng - target.lng, lat: c.lat - target.lat };
        return;   // the first frame of a glide stands still: its time starts here, after the card was built
      }
      const g = following.glide, u = Math.min(1, (now - g.t0) / GLIDE_MS);
      const left = 1 - u * u * u * (u * (6 * u - 15) + 10);   // the share of the gap still to go (smootherstep)
      if (u >= 1) { following.locked = true; following.glide = null; return moveTo(target); }
      moveTo(new LngLat(target.lng + g.lng * left, target.lat + g.lat * left));
    },
    // The passenger stations: [{ sig, name, lon, lat }].
    // The disruptions to show (src/disruptions.js): a GeoJSON of their stretches and marks ({ id, level }).
    showDisruptions,   // Settings → Disruptions on the map changed
    async setDisruptions(geojson) {
      data.disruptions = geojson ?? empty();
      await ready;
      if (isReady) map.getSource('disruptions').setData(data.disruptions);
    },
    async setStations(list) {
      // small: 1 for the smaller stations (src/big-stations.json); the bigger ones first, so where names collide theirs
      // are kept.
      data.stations = { type: 'FeatureCollection', features: list.map(st => ({
        type: 'Feature', properties: { sig: st.sig, name: st.name, country: st.country ?? '', small: BIG.has(st.sig) ? 0 : 1 },
        geometry: { type: 'Point', coordinates: [st.lon, st.lat] } })).sort((a, b) => a.properties.small - b.properties.small) };
      await ready;
      if (isReady) map.getSource('stations').setData(data.stations);
      if (routeSigs.length) routeNames();
    },
    // The open train's legs abroad (src/abroad.js abroadEnds, with coords: [from, to] the way the train goes); null
    // or []: none. A foreign station outside the map's bounds (Austria, Italy) gets none (the card still names it).
    async setAbroad(legs) {
      const inside = ([lon, lat]) => lon >= ABROAD_BOUNDS[0][0] && lon <= ABROAD_BOUNDS[1][0] && lat >= ABROAD_BOUNDS[0][1] && lat <= ABROAD_BOUNDS[1][1];
      const shown = (legs ?? []).filter(l => l.coords.every(inside));
      const end = l => (l.dir === 'to' ? l.coords[1] : l.coords[0]);
      data.abroad = { type: 'FeatureCollection', features: shown.flatMap(l => [
        { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: l.coords } },
        { type: 'Feature', properties: { flag: `flag-${hasFlag(l.country) ? l.country : 'none'}` }, geometry: { type: 'Point', coordinates: end(l) } }]) };
      abroadNames = shown.map(l => ({ type: 'Feature', properties: { sig: l.sig, name: l.name, rank: 0 }, geometry: { type: 'Point', coordinates: end(l) } }));
      // The march: a step every 100 ms while a leg is shown and the page is in view; still for less motion.
      clearInterval(marchTimer);
      marchTimer = null;
      if (shown.length && !reduceMotion()) {
        marchTimer = setInterval(() => {
          if (document.hidden || !isReady || !map.getLayer('path-abroad')) return;
          // (only while the leg is on the screen: each step lays it out again and draws the whole map; 2026-12-02)
          const b = map.getBounds(), pad = (b.getEast() - b.getWest()) * 0.05;
          // (by the leg's box: zoomed in on its middle neither end is on the screen; the review of 2026-12-02)
          const onScreen = l => { const lo = l.coords.map(c => c[0]), la = l.coords.map(c => c[1]);
            return Math.max(...lo) > b.getWest() - pad && Math.min(...lo) < b.getEast() + pad && Math.max(...la) > b.getSouth() - pad && Math.min(...la) < b.getNorth() + pad; };
          if (!shown.some(onScreen)) return;
          marchStep = (marchStep + 1) % MARCH.length;
          map.setPaintProperty('path-abroad', 'line-dasharray', MARCH[marchStep]);
        }, 100);
      }
      await ready;
      if (!isReady) return;
      map.getSource('abroad')?.setData(data.abroad);
      routeNames();
    },
    get routeStationsNow() { return routeSigs; },
    // The open train's stations (signatures, in order) get their names in pills; null: none.
    async setRouteStations(sigs) {
      routeSigs = sigs ?? [];
      await ready;
      routeNames();
    },
    // Draw a train's whole path (path.js) and its stops; null: none.
    // The open train's route line. slide (src/path-follow.js, when the line changed to follow its train): the changed
    // stretch moves from its old place to its new one in slide.ms instead of jumping ({ a, b: where it lies in the new
    // line, in line progress; from, to: its points before and after, as many each; dots: stop dots that move with it,
    // [{ i, from, to }] }).
    async setPath(path, slide = null) {
      const features = [];
      if (path && path.coords.length > 1) {
        features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: path.coords } });
        const along = progressAlong(path);
        const share = (k, f) => along[k] + ((along[k + 1] ?? along[k]) - along[k]) * (f ?? 0);
        path.stops.forEach((c, i) => features.push({ type: 'Feature', properties: { f: share(path.stopAt[i], path.stopF?.[i]) },
          geometry: { type: 'Point', coordinates: c } }));
      }
      pathMetres = 0;
      if (path) for (let i = 1; i < path.coords.length; i++) {
        const [a, b] = [path.coords[i - 1], path.coords[i]], k = Math.cos(a[1] * Math.PI / 180);
        pathMetres += Math.hypot((b[0] - a[0]) * k, b[1] - a[1]) * 111195;
      }
      const full = { type: 'FeatureCollection', features };
      if (slide && path) {
        // Its dots' colour share (f) as on the new line; hidden on the line while they slide.
        const moving = new Set(slide.dots.map(d => d.i));
        sliding = { ...slide, t0: null, full, dotF: slide.dots.map(d => features[1 + d.i]?.properties.f ?? 0) };
        data.path = { type: 'FeatureCollection', features: features.map((x, k) => (k > 0 && moving.has(k - 1) ? { ...x, properties: { ...x.properties, hide: 1 } } : x)) };
        slideGap = { a: slide.a, b: slide.b };
      } else {
        sliding = null;
        slideGap = null;
        data.path = full;
        data['path-slide'] = empty();
      }
      await ready;
      if (!isReady) return;
      map.getSource('path').setData(data.path);
      if (!sliding) map.getSource('path-slide')?.setData(data['path-slide']);
      else stepSlide(performance.now());
      paintPath();
    },
    // The open train's stretches whose way is not known (src/route-overlay.js; TODO 77): [{ a, b, coords }] (a, b: where
    // it lies on the shown path, in line progress; coords: the dashed line to draw, [[lon, lat]]), or null: none.
    // The path is left out from a to b.
    async setUnknown(list) {
      unknownGaps = (list ?? []).map(u => ({ a: u.a, b: u.b }));
      data.unknown = { type: 'FeatureCollection', features: (list ?? []).filter(u => u.coords?.length > 1)
        .map(u => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: u.coords } })) };
      await ready;
      if (!isReady) return;
      map.getSource('unknown')?.setData(data.unknown);
      paintPath();
    },
    // How far along the shown path the train is (0 to 1, as path.js progressAt): the darker green ends there.
    setPathProgress(f) {
      // Only when the change shows: half a pixel along the path at this zoom. The colours were set again in every
      // frame, each time making the line's colour ramp anew.
      const metresPerPx = 40075016.686 * Math.cos(map.getCenter().lat * Math.PI / 180) / (512 * 2 ** map.getZoom());
      if (pathMetres && Math.abs(f - pathProgress) * pathMetres < 0.5 * metresPerPx && !(f === 0 || f === 1)) return;
      if (Math.abs(f - pathProgress) < 1e-6) return;
      pathProgress = f;
      paintPath();
    },
    // Show the whole of a path above the panel at the bottom.
    async fitPath(path) {
      if (!path || path.coords.length < 2) return;
      return fitBox(boxOf(path.coords));
    },
    fitBox,
    // Places ([{ lon, lat }]) all in view above the sheet (a group's trains, a saved trip's stations).
    fitPlaces: list => fitBox(boxOf(list.map(p => [p.lon, p.lat]))),
    // Fly to a place ({ lon, lat }), zooming in to at least minZoom, so that it lands in the middle of the map above
    // the panel or board (the room kept free for those is no longer changed: in a tilted view that made the map
    // jump, Max 2026-11-13 evening: "when deselecting a train the camera snap zooms out a bit").
    // train: the place is the followed train's (the flight then keeps aiming at it, above).
    async goTo(place, minZoom, train = false) {
      await ready;
      flying = true;   // the camera leaves the followed train alone until it lands
      chase = train ? { lon: place.lon, lat: place.lat } : null;
      const f = defaultFocus();
      map.flyTo({ center: [place.lon, place.lat], zoom: Math.max(map.getZoom(), minZoom), duration: 1200, essential: true,
        offset: [f.x - box.clientWidth / 2, f.y - box.clientHeight / 2] });
    },
    // Ring the train with this id (null: none). Its dot and label are then drawn by the selection marker.
    async select(id) {
      if (id !== selected) selHold.g = null;   // (another train's label: put, not glided from the last one's side)
      selected = id;
      drawnHeld = null;   // close in, the ring under the model comes or goes at the next drawing (setTrains)
      await ready;
      if (isReady) applySelectionFilters();
      if (!id && selShown) { selMarker.remove(); selShown = false; selLabel.hidden = true; map.off('move', holdLabel); }
    },
    // Called every frame with the selected train's place (the one the camera uses) and its label and colour
    // ({ label, late, stale }), or null.
    setSelectedPlace(place, props) {
      // No details (props): the train has just left the map (arrived, or silent too long) while its last place is still
      // known; the marker goes too (Max, 2026-11-15: "props is null" with 2047 after Herrljunga).
      if (!isReady || !selected || !place || !props) {
        if (selShown) { selMarker.remove(); selShown = false; selLabel.hidden = true; map.off('move', holdLabel); }
        return;
      }
      // Moved only when the train moved (the map moves it with the camera itself).
      const ll = selMarker.getLngLat();
      if (!selShown || ll.lng !== place.lon || ll.lat !== place.lat) selMarker.setLngLat([place.lon, place.lat]);
      if (!selShown) { selMarker.addTo(map); selShown = true; map.getCanvasContainer().appendChild(selLabel); selLabel.hidden = false; selLabelDims = null; selHold.held = null; selHold.g = null; map.on('move', holdLabel); }
      // The same bubble as the others (company small above, the number, the minutes in their colour), ringed in the accent.
      const company = props.company && map.getZoom() >= modelZoom() ? props.company : '';
      const text = `${company}|${props.label}`;
      if (text !== selText) {
        selText = text;
        const { number, minutes, rest } = splitLabel(props.label);
        const el = (tag, cls, txt) => Object.assign(document.createElement(tag), { className: cls, textContent: txt });
        selLabelDims = null;   // (its words changed: measured again)
        selLabel.replaceChildren(selBg, ...(company ? [el('span', 'co', company)] : []), el('b', '', number),
          ...(minutes === null ? [] : [el('span', `m ${lateClass(minutes)}`, minutesText(minutes))]), ...(rest ? [rest] : []));
      }
      const tri = true;   // (the drop: the only symbol since 2026-11-29)
      const shape = arrow();   // the selected train's symbol: the same shape as the map's
      if (selShape.getAttribute('d') !== shape) selShape.setAttribute('d', shape);
      selStale = Boolean(props.stale);
      selLate = props.late;
      // (a picked train held where it isn't running, Rewind: no model is drawn there, so its symbol and ring at every zoom)
      const cls =`sel-train late-${props.stale ? 'stale' : props.late}${modelsAt(map.getZoom()) && !props.held ? ' model' : ''}${tri ? ' tri' : ''} drop`;
      if (cls !== selClass) { selEl.className = selClass = cls; selLabel.classList.toggle('stale', Boolean(props.stale)); selLabelDims = null; }
      // The triangle turned the way the train goes (the marker lies on the map and turns with it).
      const turn = tri ? `rotate(${(place.bearing ?? 0).toFixed(1)}deg)` : '';
      if (selDot.style.transform !== turn) selDot.style.transform = turn;
      // Round a toy the ring is as wide as the toy is long, plus a margin; otherwise the dot-sized ring (CSS).
      const ring = isToy() && map.getZoom() >= modelZoom() && !props.held ? `${settings.toySize + 16}px` : '';
      if (selEl.style.width !== ring) { selEl.style.width = ring; selEl.style.height = ring; }
      holdLabel();
    },
    // Draw the map now, in this frame (camera, 3D trains and the selection marker all from the same moment).
    drawNow() { if (isReady) map.redraw(); },
    // Draw now when this place ({ lon, lat }: the open train) has moved a tenth of a pixel or more since it was last
    // drawn here. A standing train then costs no drawing at all; a moving camera makes the map draw itself.
    drawIfMoved(place) {
      // (at the drops' zooms the open train is a page marker the map moves itself, its drop left out: nothing of the map
      // changes; the map was drawn for it every tenth of a pixel, 2026-12-02)
      if (!isReady || !modelsAt(map.getZoom())) return;
      const metresPerPx = 40075016.686 * Math.cos(place.lat * Math.PI / 180) / (512 * 2 ** map.getZoom());
      const was = lastDrawnPlace;
      const moved = !was || Math.hypot((place.lon - was.lon) * Math.cos(place.lat * Math.PI / 180), place.lat - was.lat) * 111195 >= 0.1 * metresPerPx;
      if (!moved) return;
      lastDrawnPlace = { lon: place.lon, lat: place.lat };
      trainsWanted = 'now';
    },
    // The end of the page's frame (src/frame.js): the trains drawn if they moved (setTrains, drawIfMoved), alone on
    // their own canvas where they can be, else by the map: in this frame ('now') or its next ('soon'), as before.
    // The page's labels still settling and no drawing coming: placed again (they are page elements; no map drawing).
    drawTrains() {
      const want = trainsWanted, settle = labelsSettling;
      trainsWanted = null;
      labelsSettling = false;
      if (!isReady) return;
      if (want && !drawAlone()) { if (want === 'now') map.redraw(); else map.triggerRepaint(); return; }
      if (settle && !want) { placeNearLabels(); placePastLabels(); }
    },
    // Show one set of rail lines (a key of RAIL_SOURCES), or none (null).
    async showRail(id) {
      await ready;
      shownRail = id;
      if (isReady) for (const key of Object.keys(RAIL_SOURCES))
        map.setLayoutProperty(`rail-${key}`, 'visibility', key === id ? 'visible' : 'none');
      if (isReady && map.getLayer('rail-edge')) map.setLayoutProperty('rail-edge', 'visibility', id === 'trv' ? 'visible' : 'none');
      if (id && !loaded.has(id) && railData[id]) {
        loaded.add(id);
        railData[id]().then((g) => { data[`rail-${id}`] = g; map.getSource(`rail-${id}`)?.setData(g); })
          .catch(e => console.warn(`rail lines: ${e.message}`));
      }
    },
    get shownRail() { return shownRail; },
    // After a change of language: only the words on the map change (the buttons' names; the "3 trains" labels take
    // the new words on the next frame). The layers stay (they used to be taken away and added again).
    async relabel() {
      await ready;
      relabelControls();
      nameCompass();
      placeNames(map, lang() === 'sv');
      slider.relabel();
      map.triggerRepaint();
    },
    // The sun's line: drawn again when its moment has moved a minute (force: now); shown or hidden (Settings → Day and
    // night).
    sunUpdate(force = false) { if (isReady && settings.dayNight) sun.update(force); },
    sunShow() { if (isReady) sun.show(); },
    // A place on the screen ({ x, y } in the page), e.g. for The day's bubble over a train.
    project(lon, lat) { const p = map.project([lon, lat]); return { x: p.x, y: p.y }; },
    // A label of w × h by the train at lon/lat, placed as the selected train's own label (placeBy), but clear of its
    // whole ring as drawn (tilted with the map): a bubble taller than the label would cover a 3D train from 16 px
    // (Max, 2026-11-27: "Following label covers the train"). hold is that label's { side, sideAt, held }, kept by its
    // owner (Rewind's bubble, src/day-view.js). -> hold
    // ring false: not by the picked train (a station's bubble, src/day-view.js): no room for its ring.
    // lookSide: false keeps the side it has (the map's 'move' call, src/day.js: as holdLabel's, 2026-12-02).
    labelAt(hold, lon, lat, w, h, ring = true, lookSide = true) {
      const p = map.project([lon, lat]);
      let { dy, dx } = labelGap();
      if (ring && selShown) { const [rw, rh] = selRectSize(); dy = Math.max(dy, rh / 2 + 6); dx = Math.max(dx, rw / 2 + 6); }
      return placeBy(hold, p, w, h, dy, dx, true, lookSide);
    },
    // Rewind: the picked train's trip so far (src/day-view.js trail): lines [[lon, lat], ...] in the accent with a soft
    // edge, under the trains; null takes it away. Its layers come with the first line (and again after the map's style
    // was swapped, light/dark).
    // Rewind's trails (src/frame.js): a FeatureCollection of lines, each from its tail to its train, properties.late its
    // lateness ('ontime', 'some', 'late', 'unknown'); null takes them away. Each fades from clear at its tail to its
    // lateness's colour at the train (one layer per colour: a gradient can't read a line's own properties), under the
    // trains, drawn with the drops (src/dots-gl.js, since 2026-12-02; until then a map source and four layers rebuilt in
    // every frame: Rewind with trails at 8-9 frames a second on Max's Moto). Since then over the picked train's line.
    setTails(fc) {
      if (!isReady) return;
      if (!fc?.features.length && !dotLayer.hasTails()) return;   // (none before, none now: nothing to draw again; paused, every 250 ms)
      dotLayer.setTails(fc?.features ?? []);
      // (drawn with the drops: alone on their own canvas where they can be, at the frame's end; close in, where the models
      // show, into the map's frame, which then draws the models with them)
      if (modelsAt(map.getZoom())) map.triggerRepaint(); else trainsWanted ??= 'soon';
    },
    setTrail(lines) { trailNow = lines; putTrail(); },
    // fn(id) -> { company, ends } or null: more for the label under the mouse (Rewind: the train as it was then)
    hoverMore(fn) { hoverMoreOf = fn; hoverId = null; },
    // fn() after every move of the camera, before the map draws it (a label kept with its train); -> stop
    onMove(fn) { map.on('move', fn); return () => map.off('move', fn); },   // (#map fills the window from its top left)
    // fn() when a finger or the mouse starts moving the map: a drag, a pinch or a wheel's zoom, a turn, a tilt (the
    // camera's own moves, a follow or a fly, carry no event of the hand and don't count)
    onHandMove(fn) {
      const go = (e) => { if (e.originalEvent) fn(); };
      for (const type of ['dragstart', 'zoomstart', 'rotatestart', 'pitchstart']) map.on(type, go);
    },
    get slider() { return slider; },
    sliderShow,
    // After a settings change (look, toys, zoom): our layers again, and for light/dark the other base map
    // first. Nothing is reloaded; the trains, stations, path and rail lines are put back from what they showed.
    async applySettings() {
      await ready;
      const want = isDark();
      if (want === dark) {
        if (!isReady) return;   // a base map swap is under way; it adds the layers as they should be
        removeLayers();
        addLayers();
        putTrail();
        return;
      }
      dark = want;
      isReady = false;
      map.once('style.load', () => {
        restyleBase(map, dark);
        placeNames(map, lang() === 'sv');
        removeLayers();
        addSources();
        addLayers();
        isReady = true;
        putTrail();
      });
      layer3d?.release();   // (the trains' own canvas emptied: the layer goes without onRemove)
      dotLayer.release();
      map.setStyle(styleUrl(dark), { diff: false });
      // (a base map that doesn't come (no signal as Look on Auto turns dark at sunset) left the map without trains until
      // a reload: asked again every 15 s until it comes; the code review of 2026-11-28)
      clearTimeout(swapAgain);
      // (the failed one dropped first, or the library waits for it for ever and never asks: see styleAgain above;
      // found in the review before version 1, 2026-12-04)
      const again = () => {
        if (isReady) return;
        map.setStyle(null, { diff: false, transformStyle: null });
        map.setStyle(styleUrl(dark), { diff: false });
        swapAgain = setTimeout(again, 15000);
      };
      swapAgain = setTimeout(again, 15000);
    },
  };
}
