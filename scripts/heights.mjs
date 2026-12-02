// Shared by fetch-osm.mjs and fetch-heights.mjs: fills in building heights that
// OSM only guessed, using the cached Overture table (data/overture-heights.json).
import { readFileSync, existsSync } from 'node:fs';

export const HEIGHTS_FILE = new URL('../data/overture-heights.json', import.meta.url);

/** Mutates world.buildings; returns count applied, or null if no cache exists. */
export function applyHeights(world) {
  if (!existsSync(HEIGHTS_FILE)) return null;
  const table = JSON.parse(readFileSync(HEIGHTS_FILE, 'utf8')).heights;
  let n = 0;
  for (const b of world.buildings) {
    // Priority: OSM height tag > OSM levels > Overture (Microsoft ML) > default guess.
    if (b.hs !== 'default') continue;
    const h = table[b.id];
    if (!(h > 2)) continue;
    b.h = Math.round(h * 10) / 10;
    b.hs = 'overture';
    n++;
  }
  return n;
}
