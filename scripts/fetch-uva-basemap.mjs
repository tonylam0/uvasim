// Downloads UVA's own stylised campus basemap (UVA GES "VTP_UVABasemap_Stylized", the
// vector tiles behind the FM visitor map at experience.arcgis.com) over the world bbox and
// keeps the ground-level detail as local-metre geometry in public/data/uva-world.json:
//
//   world.ground = {
//     walk:  [[ring, ring...], ...]   paved walks/plazas (outer + hole rings, even-odd)
//     drive, parking, roads, water, athletic, beds, turf, groundcover, structures, walls
//     steps: [x1, z1, x2, z2, ...]    one segment per step nosing, as drawn on the map
//     bushes:[x, z, ...]
//   }
//
// Usage: npm run fetch-basemap
import { readFileSync, writeFileSync } from 'node:fs';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader as Pbf } from 'pbf';
import { project } from '../src/geo.js';

const URL_ = 'https://tiles.arcgis.com/tiles/lipaMyHWQlV3h6yZ/arcgis/rest/services/VTP_UVABasemap_Stylized/VectorTileServer/tile/';
const Z = 16;
const worldUrl = new URL('../public/data/uva-world.json', import.meta.url);
const world = JSON.parse(readFileSync(worldUrl));
const [s, w, n, e] = world.bbox;

const N = 2 ** Z;
const tx = (lon) => ((lon + 180) / 360) * N;
const ty = (lat) => ((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * N;
const X0 = Math.floor(tx(w)), X1 = Math.floor(tx(e)), Y0 = Math.floor(ty(n)), Y1 = Math.floor(ty(s));

// layer -> output key (polygons), with optional _symbol filter
const POLY = {
  'Sidewalk/Walking Path': 'walk',
  'Sidewalk/Walking Path - Close In': 'walk',
  'Parking Lots Boundary': 'parking',
  Parking_Non_UVA: 'parking',
  'Merged Roads Boundary': 'roads',
  'MainRoads 36000 - 2260': 'roads',
  'MainRoads >36000': 'roads',
  'Bodies of Water': 'water',
  Cemetery: 'turf',
  Boundary: 'campus',
  Structures: 'structures',
  Walls: 'walls',
  'No Parking:1': 'noParking',
  'UVa Buildings Roofs': 'roofs',
  'Building Footprints': 'footprints',
  'UVa Buildings Roofs - Slate': 'roofSlate',
  'UVa Buildings Roofs - Metal Seam': 'roofMetal',
  'UVa Buildings - Green Roofs': 'roofGreen',
  'UVa Buildings Glass': 'roofGlass',
};
// painted lines: parking stalls and road markings
const LINES = {
  ParkingLotLines_GDB: 'stalls', ParkingLotLines_Garages: 'stalls',
  PavementMarkingsLines: 'markings', 'PavementMarkingsLines_Close In': 'markings',
  PavementMarkingsCenterLines: 'centerlines', PavementMarkingsLines_Stopbar: 'stopbars',
  'Sports Lines_High': 'sportLines',
  Trails: 'trails',
};
const LANDSCAPE = { 1: 'forest', 2: 'garden', 5: 'beds', 6: 'planting' };
const CLASSED = {
  'Landscape_Maintained': (s) => LANDSCAPE[s] || 'turf',
  Drive: (s) => (s === 1 ? 'unpaved' : 'drive'),
  'Athletic Field/Court': (s) => ['turfBlue', 'turfArt', 'courtHard', 'courtHard', 'athletic', 'sand', 'track', 'courtHard'][s] || 'athletic',
  Sportsfields_Polygons_High: (s) => ({ 0: 'courtHard', 1: 'courtOrange', 2: 'courtOrange', 6: 'courtOrange', 7: 'sand', 8: 'courtOrange' })[s],
  'South Lawn Bridge Field': (s) => ['turfArt', 'courtHard', 'courtHard', 'athletic', 'sand', 'track'][s],
};

const out = { walk: [], drive: [], unpaved: [], campus: [], forest: [], garden: [], planting: [], turfBlue: [], turfArt: [], courtHard: [], courtOrange: [], sand: [], track: [], trails: [], parking: [], roads: [], water: [], athletic: [], structures: [], walls: [], beds: [], groundcover: [], turf: [], steps: [], bushes: [],
  noParking: [], roofs: [], footprints: [], roofSlate: [], roofMetal: [], roofGreen: [], roofGlass: [], stalls: [], markings: [], centerlines: [], stopbars: [], sportLines: [] };

/** Sutherland-Hodgman clip of a ring to the tile square [0, ext]: drops the tile buffer, so
 *  features split across tiles meet edge to edge instead of overlapping. */
function clipRing(r, ext) {
  let pts = r;
  const edges = [[(p) => p.x >= 0, (a, b) => ({ x: 0, y: a.y + ((b.y - a.y) * (0 - a.x)) / (b.x - a.x) })],
    [(p) => p.x <= ext, (a, b) => ({ x: ext, y: a.y + ((b.y - a.y) * (ext - a.x)) / (b.x - a.x) })],
    [(p) => p.y >= 0, (a, b) => ({ x: a.x + ((b.x - a.x) * (0 - a.y)) / (b.y - a.y), y: 0 })],
    [(p) => p.y <= ext, (a, b) => ({ x: a.x + ((b.x - a.x) * (ext - a.y)) / (b.y - a.y), y: ext })]];
  for (const [inside, cut] of edges) {
    const res = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const ia = inside(a), ib = inside(b);
      if (ia) res.push(a);
      if (ia !== ib) res.push(cut(a, b));
    }
    pts = res;
    if (pts.length < 3) return null;
  }
  return pts;
}
/** Liang-Barsky clip of segment a-b to the tile square; null when outside. */
function clipSeg(a, b, ext) {
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x], [dx, ext - a.x], [-dy, a.y], [dy, ext - a.y]]) {
    if (p === 0) { if (q < 0) return null; continue; }
    const r = q / p;
    if (p < 0) { if (r > t1) return null; if (r > t0) t0 = r; } else { if (r < t0) return null; if (r < t1) t1 = r; }
  }
  return [{ x: a.x + dx * t0, y: a.y + dy * t0 }, { x: a.x + dx * t1, y: a.y + dy * t1 }];
}

const r2 = (v) => Math.round(v * 100) / 100;
// Registration: scored against the 2015 lidar (building edges: high inside, low outside),
// the basemap sits ~1 m north-west of the lidar and of OSM; OSM scores best unshifted.
// Shift the basemap onto them (local metres, x east, z south).
const SHIFT_X = 0.5, SHIFT_Z = 1.0;
let tiles = 0, bytes = 0;
const jobs = [];
for (let y = Y0; y <= Y1; y++) for (let x = X0; x <= X1; x++) jobs.push([x, y]);
const results = new Map();
let next = 0;
async function worker() {
  while (next < jobs.length) {
    const [x, y] = jobs[next++];
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await fetch(`${URL_}${Z}/${y}/${x}.pbf`, { signal: AbortSignal.timeout(60_000) });
        if (res.status === 404) break;
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        results.set(`${x},${y}`, new Uint8Array(await res.arrayBuffer()));
        break;
      } catch (err) {
        if (attempt >= 4) throw err;
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
    }
  }
}
await Promise.all(Array.from({ length: 6 }, worker));

for (const [x, y] of jobs) {
  const buf = results.get(`${x},${y}`);
  if (!buf) continue;
  tiles++; bytes += buf.length;
  const t = new VectorTile(new Pbf(buf));
  const toLocal = (p, ext) => {
    const lon = ((x + p.x / ext) / N) * 360 - 180;
    const yy = (y + p.y / ext) / N;
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * yy))) * 180) / Math.PI;
    const q = project(lat, lon);
    return [r2(q.x + SHIFT_X), r2(q.z + SHIFT_Z)];
  };
  const polys = (layer, key, filter) => {
    const l = t.layers[layer];
    if (!l) return;
    for (let i = 0; i < l.length; i++) {
      const f = l.feature(i);
      if (f.type !== 3) continue;
      const k = filter ? filter(f.properties._symbol) : key;
      if (!k) continue;
      const rings = [];
      for (const ring of f.loadGeometry()) {
        const c = clipRing(ring.slice(0, -1), l.extent);
        if (!c) continue;
        const flat = [];
        for (const p of c) flat.push(...toLocal(p, l.extent));
        rings.push(flat);
      }
      if (rings.length) out[k].push(rings);
    }
  };
  for (const [layer, key] of Object.entries(POLY)) polys(layer, key);
  for (const [layer, fn] of Object.entries(CLASSED)) polys(layer, null, fn);
  const segs = (layer, key) => {
    const st = t.layers[layer];
    if (st) for (let i = 0; i < st.length; i++) {
      if (st.feature(i).type !== 2) continue;
      for (const line of st.feature(i).loadGeometry()) {
        for (let j = 0; j + 1 < line.length; j++) {
          const c = clipSeg(line[j], line[j + 1], st.extent);
          if (c) out[key].push(...toLocal(c[0], st.extent), ...toLocal(c[1], st.extent));
        }
      }
    }
  };
  segs('Steps', 'steps');
  for (const [layer, key] of Object.entries(LINES)) segs(layer, key);
  const bu = t.layers.Bushes;
  if (bu) for (let i = 0; i < bu.length; i++) {
    for (const pts of bu.feature(i).loadGeometry()) for (const p of pts) {
      if (p.x < 0 || p.y < 0 || p.x >= bu.extent || p.y >= bu.extent) continue;
      out.bushes.push(...toLocal(p, bu.extent));
    }
  }
}

// ---- stair flights from the step lines: parallel nosings ~0.3 m apart ----
function flightsFrom(st) {
  const segs = [];
  for (let i = 0; i < st.length; i += 4) {
    const dx = st[i + 2] - st[i], dz = st[i + 3] - st[i + 1], L = Math.hypot(dx, dz);
    if (L < 0.5) continue;
    let ux = dx / L, uz = dz / L;
    if (ux < 0 || (ux === 0 && uz < 0)) { ux = -ux; uz = -uz; }
    segs.push({ mx: (st[i] + st[i + 2]) / 2, mz: (st[i + 1] + st[i + 3]) / 2, ux, uz, L, a: [st[i], st[i + 1]], b: [st[i + 2], st[i + 3]] });
  }
  const parent = segs.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const grid = new Map();
  const key = (x, z) => `${Math.floor(x / 2)},${Math.floor(z / 2)}`;
  segs.forEach((g, i) => { const k = key(g.mx, g.mz); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i); });
  segs.forEach((g, i) => {
    const gx = Math.floor(g.mx / 2), gz = Math.floor(g.mz / 2);
    for (let ox = -1; ox <= 1; ox++) for (let oz = -1; oz <= 1; oz++) for (const j of grid.get(`${gx + ox},${gz + oz}`) || []) {
      if (j <= i) continue;
      const h = segs[j];
      if (Math.abs(g.ux * h.ux + g.uz * h.uz) < Math.cos((10 * Math.PI) / 180)) continue;
      if (h.L / g.L > 1.7 || g.L / h.L > 1.7) continue;
      const rx = h.mx - g.mx, rz = h.mz - g.mz;
      const perp = Math.abs(-g.uz * rx + g.ux * rz), along = Math.abs(g.ux * rx + g.uz * rz);
      if (perp < 0.15 || perp > 0.75 || along > Math.max(g.L, h.L) / 2) continue;
      parent[find(i)] = find(j);
    }
  });
  const groups = new Map();
  segs.forEach((g, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(g); });
  const flights = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    let ux = 0, uz = 0;
    for (const g of list) { const sg = g.ux * list[0].ux + g.uz * list[0].uz < 0 ? -1 : 1; ux += g.ux * sg; uz += g.uz * sg; }
    const l = Math.hypot(ux, uz); ux /= l; uz /= l;
    const vx = -uz, vz = ux;
    const ox = list[0].mx, oz = list[0].mz;
    const vs = list.map((g) => ({ v: (g.mx - ox) * vx + (g.mz - oz) * vz, g })).sort((p, q) => p.v - q.v);
    // split at landings (gaps much wider than a tread)
    const runs = [[vs[0]]];
    for (let k = 1; k < vs.length; k++) {
      if (vs[k].v - vs[k - 1].v > 0.9) runs.push([]);
      runs[runs.length - 1].push(vs[k]);
    }
    for (const run of runs) {
      if (run.length < 2) continue;
      const gaps = [];
      for (let k = 1; k < run.length; k++) gaps.push(run[k].v - run[k - 1].v);
      gaps.sort((p, q) => p - q);
      const tr = Math.min(0.5, Math.max(0.25, gaps[gaps.length >> 1]));
      let u0 = Infinity, u1 = -Infinity;
      for (const { g } of run) for (const p of [g.a, g.b]) { const u = (p[0] - ox) * ux + (p[1] - oz) * uz; u0 = Math.min(u0, u); u1 = Math.max(u1, u); }
      const n = run.length, vMid = (run[0].v + run[n - 1].v) / 2, uMid = (u0 + u1) / 2;
      const x = ox + ux * uMid + vx * vMid, z = oz + uz * uMid + vz * vMid;
      flights.push({ x: r2(x), z: r2(z), a: Math.round(Math.atan2(vx, vz) * 1000) / 1000, n, w: r2(u1 - u0), tr: r2(tr) });
    }
  }
  return flights;
}
out.flights = flightsFrom(out.steps);
world.ground = out;
writeFileSync(worldUrl, JSON.stringify(world));
const counts = Object.entries(out).filter(([k]) => k !== 'flights').map(([k, v]) => `${k} ${v.length && typeof v[0] === 'number' && k !== 'bushes' ? v.length / 4 : k === 'bushes' ? v.length / 2 : v.length}`).join(', ');
console.log(`${tiles} basemap tiles (${(bytes / 1e6).toFixed(1)} MB): ${counts}`);
console.log(`${out.flights.length} stair flights from the step lines (${out.flights.reduce((a, f) => a + f.n, 0)} steps)`);
