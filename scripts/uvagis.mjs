// Shared by fetch-uva-gis.mjs and fetch-osm.mjs: merges the cached UVA Facilities
// Management GIS layers (data/uva-gis.json) into the baked world.
import { existsSync, readFileSync } from 'node:fs';

export const UVA_GIS_FILE = new URL('../data/uva-gis.json', import.meta.url);

// Facility statuses that are not standing buildings today.
const GONE = /demol|remov|planned|proposed|future|design|inactive/i;

function inRing(x, z, p) {
  let inside = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const xi = p[i], zi = p[i + 1], xj = p[j], zj = p[j + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
function bounds(p) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (let i = 0; i < p.length; i += 2) {
    a = Math.min(a, p[i]); b = Math.min(b, p[i + 1]);
    c = Math.max(c, p[i]); d = Math.max(d, p[i + 1]);
  }
  return [a, b, c, d];
}
function area(p) {
  let s = 0;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) s += p[j] * p[i + 1] - p[i] * p[j + 1];
  return Math.abs(s / 2);
}
function centroid(p) {
  let x = 0, z = 0;
  for (let i = 0; i < p.length; i += 2) { x += p[i]; z += p[i + 1]; }
  return [x / (p.length / 2), z / (p.length / 2)];
}
// Bounding-box grid over polygons, for "which polygons contain this point".
function index(polys) {
  const G = 40, grid = new Map();
  const items = polys.map((p, i) => ({ p, i, b: bounds(p) }));
  for (const it of items) {
    for (let gx = Math.floor(it.b[0] / G); gx <= Math.floor(it.b[2] / G); gx++)
      for (let gz = Math.floor(it.b[1] / G); gz <= Math.floor(it.b[3] / G); gz++) {
        const k = `${gx},${gz}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(it);
      }
  }
  return (x, z) => {
    const hits = [];
    for (const it of grid.get(`${Math.floor(x / G)},${Math.floor(z / G)}`) || [])
      if (x >= it.b[0] && x <= it.b[2] && z >= it.b[1] && z <= it.b[3] && inRing(x, z, it.p)) hits.push(it.i);
    return hits;
  };
}
// Grid samples inside a polygon (about 120 per building).
function samples(p) {
  const [a, b, c, d] = bounds(p);
  const step = Math.max(0.75, Math.sqrt(((c - a) * (d - b)) / 160));
  const out = [];
  for (let x = a + step / 2; x < c; x += step)
    for (let z = b + step / 2; z < d; z += step) if (inRing(x, z, p)) out.push(x, z);
  return out;
}
const median = (v) => (v.length ? [...v].sort((a, b) => a - b)[v.length >> 1] : 0);

/** Mutates world. Returns a short text report. */
export function applyUvaGis(world, { verbose = false } = {}) {
  if (!existsSync(UVA_GIS_FILE)) return null;
  const gis = JSON.parse(readFileSync(UVA_GIS_FILE, 'utf8'));

  // ---- buildings: compare official footprints to OSM ----
  world.buildings = world.buildings.filter((b) => b.src !== 'uva'); // idempotent re-runs
  const osm = [...world.buildings.filter((b) => !b.part || !b.m).map((b) => b.p), ...(world.outlines || []).map((o) => o.p)];
  const inOsm = index(osm);
  const osmHit = new Uint8Array(osm.length);
  let matched = 0, partial = 0, added = 0, skipped = 0;
  const dxs = [], dzs = [], ious = [], missing = [], todo = [];
  const matchedNums = new Set();
  for (const f of gis.facilities) {
    if (f.st && GONE.test(f.st)) { skipped++; continue; }
    const S = samples(f.p);
    if (!S.length) continue;
    let covered = 0;
    const votes = new Map();
    for (let i = 0; i < S.length; i += 2) {
      const h = inOsm(S[i], S[i + 1]);
      if (h.length) covered++;
      for (const j of h) { votes.set(j, (votes.get(j) || 0) + 1); osmHit[j] = 1; }
    }
    const cov = covered / (S.length / 2);
    if (cov >= 0.5) {
      matched++;
      matchedNums.add(f.num);
      // offset to the OSM footprint that overlaps most, when it is about the same building
      const [best, v] = [...votes].sort((a, b) => b[1] - a[1])[0];
      const ao = area(osm[best]), af = area(f.p);
      if (ao / af > 0.6 && ao / af < 1.6) {
        const [fx, fz] = centroid(f.p), [ox, oz] = centroid(osm[best]);
        dxs.push(ox - fx); dzs.push(oz - fz);
        ious.push(v / (S.length / 2) * Math.min(1, af / ao));
      }
    } else if (cov >= 0.15) {
      partial++;
    } else {
      todo.push(f);
    }
  }
  // UVA buildings OSM does not have. Leftover slivers of a facility that matched
  // elsewhere (Rotunda, Scott Stadium) are skipped.
  world.walls = (world.walls || []).filter((w) => w.src !== 'uva');
  for (const f of todo) {
    const a = area(f.p), name = f.n || '';
    if (a < 12 || (matchedNums.has(f.num) && a < 150)) continue;
    if (/memorial|monument/i.test(name)) {
      // e.g. Memorial to Enslaved Laborers: a granite ring wall, not a solid block
      world.walls.push({ p: [...f.p, f.p[0], f.p[1]], h: 2.6, mat: 'stone', src: 'uva' });
    } else if (/colonnade|arcade|pergola/i.test(name)) {
      world.buildings.push({ p: f.p, h: 3.6, hs: 'uva', t: 'roof', n: name, src: 'uva' });
    } else {
      const util = /equipment|transformer|utility|generat|storage|shed/i.test(name);
      const h = util || a < 40 ? 3.5 : a < 300 ? 6.6 : 9.9;
      world.buildings.push({ p: f.p, h, hs: 'uva', n: name || undefined, src: 'uva' });
    }
    missing.push(`${name || '(unnamed)'} #${f.num} ${Math.round(a)}m²`);
    added++;
  }
  const osmOnly = osmHit.reduce((n, v) => n + (v ? 0 : 1), 0);

  // ---- trees: inventory replaces imagery-detected crowns where it covers ----
  // Crown radius from trunk diameter (inches): urban street-tree allometry,
  // crown width ft ~ 1.8 * DBH + 5.
  const inv = [];
  for (const [x, z, dbh, leaf] of gis.trees) {
    // DBH is recorded in centimetres (values run to 300; the 40-50 cluster is ordinary
    // street trees, not 4 ft trunks). Crown width ft ~ 1.8 * DBH(in) + 5.
    // No recorded diameter: a typical established grounds tree, ~30 cm.
    const dbhIn = (dbh > 0 ? dbh : 30) / 2.54;
    const r = Math.min(Math.max(((1.8 * dbhIn + 5) * 0.3048) / 2, 1.4), 8);
    inv.push(x, z, Math.round(r * 10) / 10, /ever|conif|needle/i.test(leaf) ? 1 : 0);
  }
  world.uvaTrees = inv;
  const G = 10, near = new Map();
  for (let i = 0; i < inv.length; i += 4) {
    const k = `${Math.floor(inv[i] / G)},${Math.floor(inv[i + 1] / G)}`;
    if (!near.has(k)) near.set(k, []);
    near.get(k).push(inv[i], inv[i + 1], inv[i + 2]);
  }
  const covered = (x, z, pad) => {
    const gx = Math.floor(x / G), gz = Math.floor(z / G);
    for (let a = gx - 1; a <= gx + 1; a++)
      for (let b = gz - 1; b <= gz + 1; b++) {
        const arr = near.get(`${a},${b}`) || [];
        for (let i = 0; i < arr.length; i += 3)
          if (Math.hypot(arr[i] - x, arr[i + 1] - z) < arr[i + 2] + pad) return true;
      }
    return false;
  };
  let dropped = 0;
  if (world.canopy) {
    const keep = [];
    for (let i = 0; i < world.canopy.length; i += 3) {
      // the inventory covers maintained grounds completely: drop imagery crowns anywhere near it
      if (covered(world.canopy[i], world.canopy[i + 1], 9)) { dropped++; continue; }
      keep.push(world.canopy[i], world.canopy[i + 1], world.canopy[i + 2]);
    }
    world.canopy = keep;
  }
  const osmTrees = [];
  for (let i = 0; i < world.trees.length; i += 2)
    if (!covered(world.trees[i], world.trees[i + 1], 6)) osmTrees.push(world.trees[i], world.trees[i + 1]);
  world.trees = osmTrees;

  // ---- pedestrian network: UVA's surveyed paths replace OSM footways where they overlap ----
  const MAT = { Brick: 'b', Pavers: 'b', Concrete: 'c', Metal: 'c', Pavement: 'a', Asphault: 'a', Gravel: 'g', Grass: 'g', Wood: 'w' };
  const DEFW = { b: 2.4, c: 1.8, a: 3, g: 1.5, w: 1.5, u: 1.8 };
  const uvaPaths = [];
  for (const [p, mat, wIn, steps] of gis.paths || []) {
    const m = MAT[mat] || 'u'; // u: not surveyed (blank). The map's documented default applies, not concrete
    const w = wIn > 0 ? Math.min(Math.max(wIn * 0.0254, 1.1), 6) : DEFW[m];
    uvaPaths.push({ p, w: Math.round(w * 10) / 10, m, ...(steps ? { s: steps } : {}) });
  }
  world.uvaPaths = uvaPaths;
  // segment grid for "distance to nearest UVA path"
  const SG = 12, segs = new Map();
  uvaPaths.forEach((u, ui) => {
    for (let i = 2; i < u.p.length; i += 2) {
      const ax = u.p[i - 2], az = u.p[i - 1], bx = u.p[i], bz = u.p[i + 1];
      for (let gx = Math.floor(Math.min(ax, bx) / SG); gx <= Math.floor(Math.max(ax, bx) / SG); gx++)
        for (let gz = Math.floor(Math.min(az, bz) / SG); gz <= Math.floor(Math.max(az, bz) / SG); gz++) {
          const k = `${gx},${gz}`;
          if (!segs.has(k)) segs.set(k, []);
          segs.get(k).push([ax, az, bx, bz, ui]);
        }
    }
  });
  // nearest UVA path segment within r: {d, ui, dx, dz} (unit direction of the segment)
  const nearestSeg = (x, z, r) => {
    let best = null;
    for (let gx = Math.floor((x - r) / SG); gx <= Math.floor((x + r) / SG); gx++)
      for (let gz = Math.floor((z - r) / SG); gz <= Math.floor((z + r) / SG); gz++)
        for (const [ax, az, bx, bz, ui] of segs.get(`${gx},${gz}`) || []) {
          const ex = bx - ax, ez = bz - az, L2 = ex * ex + ez * ez || 1e-9;
          const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / L2));
          const d = Math.hypot(ax + ex * t - x, az + ez * t - z);
          if (d < r && (!best || d < best.d)) { const L = Math.sqrt(L2); best = { d, ui, dx: ex / L, dz: ez / L }; }
        }
    return best;
  };
  let osmPathsDropped = 0;
  world.paths = (world.paths || []).filter((r) => {
    let n = 0, hit = 0;
    for (let i = 2; i < r.p.length; i += 2) {
      const L = Math.hypot(r.p[i] - r.p[i - 2], r.p[i + 1] - r.p[i - 1]);
      for (let t = 0; t < L; t += 2) {
        const f = t / L, x = r.p[i - 2] + (r.p[i] - r.p[i - 2]) * f, z = r.p[i - 1] + (r.p[i + 1] - r.p[i - 1]) * f;
        n++;
        if (nearestSeg(x, z, 4)) hit++;
      }
    }
    const drop = n > 0 && hit / n > 0.6;
    if (drop) osmPathsDropped++;
    return !drop;
  });

  // ---- stairs: one flight per surveyed stair point, aligned to the path it sits on ----
  const stairs = [];
  const usedSeg = new Set();
  const addFlight = (x, z, n, rails, seg) => {
    if (!seg || n < 1) return;
    const u = uvaPaths[seg.ui];
    stairs.push({ x, z, a: Math.round(Math.atan2(seg.dx, seg.dz) * 1000) / 1000, n: Math.min(n, 40), w: Math.min(Math.max(u.w, 1.2), 5), m: u.m, ...(rails ? { r: 1 } : {}) });
  };
  for (const [x, z, n, rails] of gis.stairs || []) {
    const seg = nearestSeg(x, z, 8);
    if (seg) usedSeg.add(seg.ui);
    addFlight(x, z, n || 5, rails, seg);
  }
  // stepped path links with no surveyed stair point on them: a flight at their midpoint
  uvaPaths.forEach((u, ui) => {
    if (!u.s || usedSeg.has(ui)) return;
    let L = 0;
    for (let i = 2; i < u.p.length; i += 2) L += Math.hypot(u.p[i] - u.p[i - 2], u.p[i + 1] - u.p[i - 1]);
    let acc = 0;
    for (let i = 2; i < u.p.length; i += 2) {
      const l = Math.hypot(u.p[i] - u.p[i - 2], u.p[i + 1] - u.p[i - 1]);
      if (acc + l >= L / 2) {
        const f = (L / 2 - acc) / (l || 1);
        const x = u.p[i - 2] + (u.p[i] - u.p[i - 2]) * f, z = u.p[i - 1] + (u.p[i + 1] - u.p[i - 1]) * f;
        if (!stairs.some((s) => Math.hypot(s.x - x, s.z - z) < 6)) addFlight(x, z, u.s, 0, { ui, dx: (u.p[i] - u.p[i - 2]) / (l || 1), dz: (u.p[i + 1] - u.p[i - 1]) / (l || 1) });
        break;
      }
      acc += l;
    }
  });
  world.stairs = stairs;
  world.crosswalks = (gis.crosswalks || []).map(([p, wIn]) => ({ p, w: wIn > 0 ? Math.min(wIn * 0.0254, 6) : 3 }));

  // ---- benches ----
  world.benches = gis.furniture.filter((f) => /bench/i.test(f[2])).flatMap((f) => [f[0], f[1]]);

  const off = `median OSM-vs-UVA centroid offset dx=${median(dxs).toFixed(2)} m, dz=${median(dzs).toFixed(2)} m, ` +
    `median overlap ${(median(ious) * 100).toFixed(0)}% over ${dxs.length} like-for-like pairs`;
  if (verbose && missing.length) console.log('Added from UVA GIS (missing in OSM):\n  ' + missing.join('\n  '));
  return `UVA GIS: ${gis.facilities.length} facilities -> ${matched} match OSM, ${partial} partial, ${added} added, ` +
    `${skipped} skipped (status); ${osmOnly} OSM footprints have no UVA facility (non-UVA or demolished).\n  ${off}\n  ` +
    `${inv.length / 4} inventory trees (replaced ${dropped} imagery crowns), ${world.benches.length / 2} benches.\n  ` +
    `${uvaPaths.length} UVA path links (replaced ${osmPathsDropped} OSM footways), ${stairs.length} stair flights, ${world.crosswalks.length} crosswalks.`;
}
