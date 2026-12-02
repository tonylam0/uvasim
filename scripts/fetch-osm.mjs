// Fetches OpenStreetMap data for UVA Central Grounds from Overpass and bakes it
// into a compact, pre-projected JSON file the game loads at startup.
// Usage: npm run fetch-osm
import { writeFile, mkdir } from 'node:fs/promises';
import { ORIGIN, project } from '../src/geo.js';
import { applyHeights } from './heights.mjs';
import { applyCanopy } from './canopy.mjs';
import { applyUvaGis } from './uvagis.mjs';
import { applyLidar } from './lidar.mjs';

// south, west, north, east: covers the Lawn, the Rotunda, the Corner and nearby grounds.
const BBOX = [38.0265, -78.5165, 38.0425, -78.4925];

const QUERY = `
[out:json][timeout:90];
(
  way["building"](${BBOX});
  relation["building"](${BBOX});
  way["building:part"](${BBOX});
  way["highway"](${BBOX});
  relation["highway"~"pedestrian|footway"](${BBOX});
  way["area:highway"](${BBOX});
  way["place"="square"](${BBOX});
  way["leisure"~"park|pitch|garden|common|track|stadium"](${BBOX});
  way["landuse"~"grass|recreation_ground|meadow|forest"](${BBOX});
  way["natural"~"water|wood|scrub"](${BBOX});
  way["amenity"="parking"](${BBOX});
  way["place"](${BBOX});
  way["barrier"="wall"](${BBOX});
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

// Simple 3D Buildings (https://wiki.openstreetmap.org/wiki/Simple_3D_Buildings).
// UVA is mapped with building:parts, roof shapes, roof colours and min levels, so
// we keep those. Heights: `h` = wall height to the eaves, `rh` = roof height (null
// = let the client derive it from the footprint), `m` = min height (floating parts).
const LEVEL = 3.3; // m per storey; Jefferson's buildings have tall ceilings
const num = (v) => { const n = parseFloat(v); return isNaN(n) ? null : n; };

// Returns {h, rh, m, hs}. hs (height source) lets fetch-heights.mjs replace only guesses.
function heights(t) {
  const shape = t['roof:shape'];
  const pitched = shape && shape !== 'flat';
  let rh = num(t['roof:height']);
  if (rh == null && t['roof:levels'] != null && pitched) rh = num(t['roof:levels']) * 2.6;
  const m = num(t.min_height) ?? (t['building:min_level'] != null ? num(t['building:min_level']) * LEVEL : 0);
  const H = num(t.height);
  if (H != null) return { h: Math.max(H - (rh ?? 0) - m, 0.5) + m, rh, m, hs: 'osm' };
  const lv = num(t['building:levels']);
  if (lv != null) return { h: lv * LEVEL + (t['building:part'] ? 0 : 0.6), rh, m, hs: 'levels' };
  if (t.building === 'roof') return { h: 3.6, rh, m, hs: 'levels' };
  if (['garage', 'shed', 'kiosk', 'hut'].includes(t.building)) return { h: 3.5, rh, m, hs: 'default' };
  if (t.building === 'house' || t.building === 'residential') return { h: 7, rh, m, hs: 'default' };
  return { h: 11, rh, m, hs: 'default' };
}

const colour = (v) => (v && /^#?[0-9a-f]{6}$/i.test(v) ? (v[0] === '#' ? v : '#' + v).toLowerCase() : v || undefined);

function areaKind(t) {
  // paved plazas: pedestrian areas, area:highway, squares
  if ((t.highway && (t.area === 'yes' || t.type === 'multipolygon')) || t['area:highway'] || t.place === 'square') return 'plaza';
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
  const buildings = [], roads = [], paths = [], areas = [], trees = [], walls = [];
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
      if (t.location === 'underground' || t.building === 'no' || t['building:part'] === 'no') continue;
      if (t.layer && parseFloat(t.layer) < 0) continue;
      const { h, rh, m, hs } = heights(t);
      const id = (el.type === 'way' ? 'w' : 'r') + el.id;
      for (const ring of rings) {
        const r = openRing(ring);
        if (r.length < 6) continue;
        const b = { p: r, h: r1(h), hs, id };
        if (rh != null) b.rh = r1(rh);
        if (m) b.m = r1(m);
        if (t.name) b.n = t.name;
        if (t['building:part']) b.part = 1;
        if (t.building === 'roof' || t['building:part'] === 'roof') b.t = 'roof';
        const rs = t['roof:shape'];
        if (rs) b.rs = rs;
        if (t['roof:orientation']) b.ro = t['roof:orientation'];
        const rc = colour(t['roof:colour']), bc = colour(t['building:colour']);
        if (rc) b.rc = rc;
        if (bc) b.bc = bc;
        const mat = t['building:material'] || t['building:facade:material'];
        if (mat) b.mat = mat;
        if (t.amenity === 'place_of_worship') b.church = 1;
        buildings.push(b);
      }
    } else if (t.barrier === 'wall' && el.type === 'way' && rings[0]) {
      walls.push({ p: rings[0], h: num(t.height) ?? 1.8, mat: t.material || 'brick' });
    } else if (t.highway && el.type === 'way' && t.area !== 'yes') {
      if (t.tunnel === 'yes') continue;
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
      // holes in a plaza (planting beds, the Jefferson statue's lawn) are grass
      if (k === 'plaza' && el.type === 'relation')
        for (const m of el.members.filter((m) => m.role === 'inner' && m.geometry)) {
          const r = openRing(toPts(m.geometry));
          if (r.length >= 6) areas.push({ p: r, k: 'grass' });
        }
    }
  }
  return { origin: ORIGIN, bbox: BBOX, ...dropOutlinesWithParts(buildings), roads, paths, areas, trees, walls };
}

// S3DB rule: when building:parts exist inside an outline, the parts are the 3D model
// and the outline is not drawn. The outline is kept (as `outlines`) for names,
// the minimap and landmarks.
function centroid(p) {
  let x = 0, z = 0;
  for (let i = 0; i < p.length; i += 2) { x += p[i]; z += p[i + 1]; }
  return [x / (p.length / 2), z / (p.length / 2)];
}
function inRing(x, z, p) {
  let inside = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const xi = p[i], zi = p[i + 1], xj = p[j], zj = p[j + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
function dropOutlinesWithParts(all) {
  const parts = all.filter((b) => b.part).map((b) => centroid(b.p));
  const buildings = [], outlines = [];
  for (const b of all) {
    if (!b.part && parts.some(([x, z]) => inRing(x, z, b.p))) {
      outlines.push({ p: b.p, n: b.n, h: b.h });
      continue;
    }
    buildings.push(b);
  }
  return { buildings, outlines };
}

const osm = await fetchOverpass();
const world = bake(osm);
const applied = applyHeights(world);
if (applied != null) console.log(`Applied ${applied} Overture heights from data/overture-heights.json`);
const crowns = applyCanopy(world);
if (crowns != null) console.log(`Merged ${crowns} tree crowns from data/canopy-trees.json`);
const gisReport = applyUvaGis(world);
if (gisReport) console.log(gisReport);
const lidarReport = applyLidar(world); // after UVA GIS: also measures the buildings it added
if (lidarReport) console.log(lidarReport);
await mkdir(new URL('../public/data/', import.meta.url), { recursive: true });
const out = new URL('../public/data/uva-world.json', import.meta.url);
await writeFile(out, JSON.stringify(world));
console.log(
  `Baked ${world.buildings.length} buildings/parts (${world.outlines.length} outlines replaced by parts), ` +
    `${world.walls.length} walls, ${world.roads.length} roads, ${world.paths.length} paths, ` +
    `${world.areas.length} areas, ${world.trees.length / 2} trees -> public/data/uva-world.json`,
);
