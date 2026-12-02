// Shared by fetch-canopy.mjs and fetch-osm.mjs: cached tree crowns from NAIP imagery.
import { existsSync, readFileSync } from 'node:fs';

export const CANOPY_FILE = new URL('../data/canopy-trees.json', import.meta.url);

/** Copies cached crowns (x, z, radius triples) into the world. Returns the count or null. */
export function applyCanopy(world) {
  if (!existsSync(CANOPY_FILE)) return null;
  world.canopy = JSON.parse(readFileSync(CANOPY_FILE, 'utf8')).trees;
  return world.canopy.length / 3;
}
