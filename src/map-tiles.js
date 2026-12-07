// The public page's background map as single tiles in R2 (since 2026-12-07, docs/cloudflare-move.md step 5): each
// piece of the map file data/map/sweden-<date>.pmtiles put up as its own file, tiles/<date>/<z>/<x>/<y>.pbf, by
// tools/map-file.mjs tiles (no browser code here: the tool and src/map.js both read it).
// Until then the page read the one 1.5 GB .pmtiles file piece by piece (byte ranges), which Cloudflare doesn't keep
// in its cache (a file over 512 MB): every map piece a viewer saw would have been a paid read at R2.
// TILE_SOURCE: what the map file's header says (checked by the tool before any upload): zoom 0-14 and the box it
// covers, so MapLibre asks for no piece outside it. A piece inside the box that isn't in the file (open sea, the
// other side of a border) answers 404, which MapLibre takes as empty.
export const TILE_SOURCE = { minzoom: 0, maxzoom: 14, bounds: [10.52, 55.1, 24.2399999, 69.1] };
export const tilesTemplate = (base, date) => `${base.replace(/\/$/, '')}/tiles/${date}/{z}/{x}/{y}.pbf`;
export const tileKey = (date, z, x, y) => `tiles/${date}/${z}/${x}/${y}.pbf`;
// The style's vector source for our map: single tiles (tiles: an address template) or the one file (pmtiles: its
// address, the dev page's #map=). MapLibre takes url before tiles, so url is dropped for tiles.
export function tileSource(src, { tiles = null, pmtiles = null } = {}) {
  if (tiles) {
    const { url, ...rest } = src;
    return { ...rest, ...TILE_SOURCE, tiles: [tiles] };
  }
  return { ...src, url: `pmtiles://${pmtiles}` };
}
