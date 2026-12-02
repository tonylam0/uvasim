// Fetches OpenStreetMap data for UVA Central Grounds from Overpass and bakes it
// into a compact, pre-projected JSON file the game loads at startup.
// Usage: npm run fetch-osm
import { writeFile, mkdir } from 'node:fs/promises';
import { ORIGIN, project } from '../src/geo.js';
import { applyHeights } from './heights.mjs';

// south, west, north, east: covers the Lawn, the Rotunda, the Corner and nearby grounds.
const BBOX = [38.0265, -78.5165, 38.0425, -78.4925];

const QUERY = `
[out:json][timeout:90];
(
  way["building"](${BBOX});
  relation["building"](${BBOX});
  way["building:part"](${BBOX});
  way["highway"](${BBOX});
  way["leisure"~"park|pitch|garden|common|track|stadium"](${BBOX});
  way["landuse"~"grass|recreation_ground|meadow|forest"](${BBOX});
  way["natural"~"water|wood|scrub"](${BBOX});
  way["amenity"="parking"](${BBOX});
  way["place"](${BBOX});
  node["natural"="tree"](${BBOX});
);
out geom;
`;

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.osm.jp/api/interpreter',
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Public Overpass mirrors are often overloaded (504/429): rotate mirrors with timeouts and backoff.
async function fetchOverpass(rounds = 3) {
  for (let round = 0; round < rounds; round++) {
    for (const url of ENDPOINTS) {
      try {
        console.log(`Querying ${url} ...`);
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'uvasim/0.1' },
          body: 'data=' + encodeURIComponent(QUERY),
          signal: AbortSignal.timeout(100_000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (!json.elements?.length) throw new Error('empty response');
        return json;
      } catch (err) {
        console.warn(`  failed: ${err.message}`);
      }
    }
    const wait = 10_000 * (round + 1);
    console.log(`All mirrors busy, retrying in ${wait / 1000}s ...`);
    await sleep(wait);
  }
  throw new Error('All Overpass endpoints failed. Try again in a few minutes.');
}

const r1 = (v) => Math.round(v * 10) / 10;

function toPts(geometry) {
  const out = [];
  for (const g of geometry) {
    const p = project(g.lat, g.lon);
    out.push(r1(p.x), r1(p.z));
  }
  return out;
}

// Drop the duplicated closing vertex of a closed ring.
function openRing(pts) {
  const n = pts.length;
  if (n >= 4 && pts[0] === pts[n - 2] && pts[1] === pts[n - 1]) return pts.slice(0, n - 2);
  return pts;
}

// Returns [height m, source]. Source lets fetch-heights.mjs replace only guesses.
function height(t) {
  const h = parseFloat(t.height);
  if (!isNaN(h)) return [h, 'osm'];
  const lv = parseFloat(t['building:levels']);
  if (!isNaN(lv)) return [lv * 3.6 + 1, 'levels'];
  if (['garage', 'shed', 'roof', 'kiosk', 'hut'].includes(t.building)) return [4, 'default'];
  if (t.building === 'house' || t.building === 'residential') return [8, 'default'];
  return [11, 'default'];
}

function areaKind(t) {
  if (t.natural === 'water' || t.leisure === 'swimming_pool') return 'water';
  if (t.amenity === 'parking') return 'parking';
  if (t.leisure === 'pitch' || t.leisure === 'stadium' || t.leisure === 'track') return 'pitch';
  if (t.landuse === 'forest' || t.natural === 'wood' || t.natural === 'scrub') return 'wood';
  if (t.leisure || t.landuse || t.place) return 'grass';
  return null;
}

const ROAD_W = {
  motorway: 12, trunk: 11, primary: 10, secondary: 9, tertiary: 8, residential: 7,
  unclassified: 6, living_street: 5, service: 4.5, pedestrian: 5,
  footway: 2.6, path: 2.2, steps: 2.6, cycleway: 2.6, bridleway: 2.2, corridor: 2,
};
const PATH_TYPES = new Set(['footway', 'path', 'steps', 'cycleway', 'bridleway', 'pedestrian', 'corridor']);

function bake(osm) {
  const buildings = [], roads = [], paths = [], areas = [], trees = [];
  for (const el of osm.elements) {
    const t = el.tags || {};
    if (el.type === 'node') {
      if (t.natural === 'tree') {
        const p = project(el.lat, el.lon);
        trees.push(r1(p.x), r1(p.z));
      }
      continue;
    }
    let rings = [];
    if (el.type === 'way' && el.geometry) rings = [toPts(el.geometry)];
    else if (el.type === 'relation' && el.members)
      rings = el.members.filter((m) => m.role === 'outer' && m.geometry).map((m) => toPts(m.geometry));

    if (t.building || t['building:part']) {
      if (t.location === 'underground' || t.building === 'no') continue;
      const [h, hs] = height(t);
      const id = (el.type === 'way' ? 'w' : 'r') + el.id;
      const minH = parseFloat(t.min_height) || 0;
      for (const ring of rings) {
        const r = openRing(ring);
        if (r.length < 6) continue;
        const b = { p: r, h: r1(h), hs, id };
        if (minH) b.m = minH;
        if (t.name) b.n = t.name;
        buildings.push(b);
      }
    } else if (t.highway && el.type === 'way') {
      if (t.tunnel === 'yes' || t.area === 'yes') continue;
      const w = ROAD_W[t.highway];
      if (!w) continue;
      (PATH_TYPES.has(t.highway) ? paths : roads).push({ p: rings[0], w });
    } else {
      const k = areaKind(t);
      if (!k) continue;
      for (const ring of rings) {
        const r = openRing(ring);
        if (r.length < 6) continue;
        const a = { p: r, k };
        if (t.name) a.n = t.name;
        areas.push(a);
      }
    }
  }
  return { origin: ORIGIN, bbox: BBOX, buildings, roads, paths, areas, trees };
}

const osm = await fetchOverpass();
const world = bake(osm);
const applied = applyHeights(world);
if (applied != null) console.log(`Applied ${applied} Overture heights from data/overture-heights.json`);
await mkdir(new URL('../public/data/', import.meta.url), { recursive: true });
const out = new URL('../public/data/uva-world.json', import.meta.url);
await writeFile(out, JSON.stringify(world));
console.log(
  `Baked ${world.buildings.length} buildings, ${world.roads.length} roads, ${world.paths.length} paths, ` +
    `${world.areas.length} areas, ${world.trees.length / 2} trees -> public/data/uva-world.json`,
);
