// Shared by fetch-lidar.mjs and fetch-osm.mjs: measures building heights from the cached
// lidar surface model (data/lidar-dsm.bin.gz) against the baked terrain.
//
// For each footprint: the highest non-ground return in every 1 m cell inside it.
//   - cells along the walls (0.6-2 m in)  -> eave / parapet height
//   - the 95th percentile over the roof   -> ridge
// Heights are measured from the highest ground under the footprint, which is how
// src/buildings.js places walls (eave = gMax + h).
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

export const LIDAR_FILE = new URL('../data/lidar-dsm.bin.gz', import.meta.url);
const TERRAIN_FILE = new URL('../public/data/uva-terrain.bin', import.meta.url);
export const ZBASE = 0, ZSCALE = 0.02; // stored height = ZBASE + value * ZSCALE (m, NAVD88)

export function loadTerrain() {
  const buf = readFileSync(TERRAIN_FILE);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const [cols, rows, x0, z0, dx, dz, base, scale] = new Float32Array(ab, 0, 8);
  const raw = new Uint16Array(ab, 32, cols * rows);
  // same triangulation as src/terrain.js heightAt (absolute metres here)
  return (x, z) => {
    let fx = (x - x0) / dx, fz = (z - z0) / dz;
    fx = Math.min(cols - 1.0001, Math.max(0, fx));
    fz = Math.min(rows - 1.0001, Math.max(0, fz));
    const c = Math.floor(fx), r = Math.floor(fz), u = fx - c, v = fz - r;
    const H = (cc, rr) => base + raw[rr * cols + cc] * scale;
    const a = H(c, r), d = H(c + 1, r), b = H(c, r + 1), e = H(c + 1, r + 1);
    return u + v <= 1 ? a + (d - a) * u + (b - a) * v : e + (b - e) * (1 - u) + (d - e) * (1 - v);
  };
}

function inRing(x, z, p) {
  let inside = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const xi = p[i], zi = p[i + 1], xj = p[j], zj = p[j + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
function edgeDist(x, z, p) {
  let best = Infinity;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const ax = p[j], az = p[j + 1], ex = p[i] - ax, ez = p[i + 1] - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1e-9)));
    best = Math.min(best, Math.hypot(ax + ex * t - x, az + ez * t - z));
  }
  return best;
}
const pct = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];

/** Mutates world.buildings. Returns a text report, or null when there is no cache. */
export function applyLidar(world, { verbose = false } = {}) {
  if (!existsSync(LIDAR_FILE) || !existsSync(TERRAIN_FILE)) return null;
  const buf = gunzipSync(readFileSync(LIDAR_FILE));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const [COLS, ROWS, X0, Z0] = new Float64Array(ab, 0, 4);
  const dsm = new Uint16Array(ab, 32, COLS * ROWS);
  const ground = loadTerrain();
  const at = (x, z) => {
    const c = Math.floor(x - X0), r = Math.floor(z - Z0);
    if (c < 0 || r < 0 || c >= COLS || r >= ROWS) return 0;
    const v = dsm[r * COLS + c];
    return v ? ZBASE + v * ZSCALE : 0;
  };

  let measured = 0, pitchedN = 0, lowCover = 0, keptOsm = 0;
  const diffs = [], big = [];
  for (const b of world.buildings) {
    if (b.t === 'roof' || b.m > 0) continue; // canopies and raised parts: the roof above isn't theirs alone
    const p = b.p;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, gMax = -Infinity;
    for (let i = 0; i < p.length; i += 2) {
      x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); z0 = Math.min(z0, p[i + 1]); z1 = Math.max(z1, p[i + 1]);
      gMax = Math.max(gMax, ground(p[i], p[i + 1]));
    }
    const roof = [], edge = [];
    let cells = 0;
    for (let x = Math.floor(x0) + 0.5; x < x1; x += 1)
      for (let z = Math.floor(z0) + 0.5; z < z1; z += 1) {
        if (!inRing(x, z, p)) continue;
        const d = edgeDist(x, z, p);
        if (d < 0.6) continue;
        cells++;
        const v = at(x, z);
        if (!v || v < gMax + 1.5) continue; // no return, or ground/low clutter
        roof.push(v);
        if (d < 2) edge.push(v);
      }
    if (cells < 6) continue;
    if (roof.length / cells < 0.5 || edge.length < 4) { lowCover++; continue; } // built after 2015, or under trees
    roof.sort((a, c) => a - c);
    edge.sort((a, c) => a - c);
    const ridge = pct(roof, 0.95), eaveAbs = pct(edge, 0.5);
    const rise = ridge - eaveAbs;
    const shape = b.rs;
    const taggedPitched = shape && shape !== 'flat' && shape !== 'dome';
    const area = (x1 - x0) * (z1 - z0);
    let h, rh;
    if (taggedPitched || (rise > 2.2 && area < 4000)) {
      h = eaveAbs - gMax;
      rh = Math.min(Math.max(rise, 1), 12);
    } else {
      h = pct(roof, 0.8) - gMax; // flat roof: parapet level, ignoring rooftop plant
    }
    if (!(h > 2) || h > 90) continue;
    if (b.hs === 'osm' && Math.abs(b.h - h) < Math.max(3, 0.25 * h)) { keptOsm++; continue; } // mapped heights that agree
    diffs.push(h - b.h);
    if (Math.abs(h - b.h) > 6 && b.n) big.push(`${b.n}: ${b.h.toFixed(1)} -> ${h.toFixed(1)} m (${b.hs})`);
    b.h = Math.round(h * 10) / 10;
    b.hs = 'lidar';
    if (rh != null) {
      b.rh = Math.round(rh * 10) / 10;
      if (!taggedPitched) b.rs = 'hipped';
      pitchedN++;
    }
    measured++;
  }
  diffs.sort((a, c) => a - c);
  if (verbose && big.length) console.log('Largest corrections:\n  ' + big.slice(0, 40).join('\n  '));
  return `lidar: ${measured} building heights measured (${pitchedN} pitched roofs), ${keptOsm} OSM-tagged heights confirmed, ` +
    `${lowCover} skipped (too few returns: newer than the 2015 survey or under trees). ` +
    `Median change ${diffs.length ? pct(diffs, 0.5).toFixed(1) : 0} m.`;
}

/** Measures one footprint ring (flat local x,z) against the 2015 lidar surface model.
 *  Returns null without a cache. measure(p) -> { gMin, gMax, eave, ridge, flat, cover, cells }
 *  (absolute metres NAVD88; eave/ridge null when returns are too sparse). */
export function lidarSampler() {
  if (!existsSync(LIDAR_FILE) || !existsSync(TERRAIN_FILE)) return null;
  const buf = gunzipSync(readFileSync(LIDAR_FILE));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const [COLS, ROWS, X0, Z0] = new Float64Array(ab, 0, 4);
  const dsm = new Uint16Array(ab, 32, COLS * ROWS);
  const ground = loadTerrain();
  const at = (x, z) => {
    const c = Math.floor(x - X0), r = Math.floor(z - Z0);
    if (c < 0 || r < 0 || c >= COLS || r >= ROWS) return 0;
    const v = dsm[r * COLS + c];
    return v ? ZBASE + v * ZSCALE : 0;
  };
  const measure = (p) => {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, gMax = -Infinity, gMin = Infinity;
    for (let i = 0; i < p.length; i += 2) {
      x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); z0 = Math.min(z0, p[i + 1]); z1 = Math.max(z1, p[i + 1]);
      const g = ground(p[i], p[i + 1]);
      gMax = Math.max(gMax, g); gMin = Math.min(gMin, g);
    }
    const roof = [], edge = [];
    let cells = 0;
    for (let x = Math.floor(x0) + 0.5; x < x1; x += 1)
      for (let z = Math.floor(z0) + 0.5; z < z1; z += 1) {
        if (!inRing(x, z, p)) continue;
        const d = edgeDist(x, z, p);
        if (d < 0.6) continue;
        cells++;
        const v = at(x, z);
        if (!v || v < gMax + 1.5) continue;
        roof.push(v);
        if (d < 2) edge.push(v);
      }
    const cover = cells ? roof.length / cells : 0;
    if (cells < 6 || cover < 0.5 || edge.length < 4) return { gMin, gMax, eave: null, ridge: null, flat: null, cover, cells };
    roof.sort((a, c) => a - c);
    edge.sort((a, c) => a - c);
    return { gMin, gMax, eave: pct(edge, 0.5), ridge: pct(roof, 0.95), flat: pct(roof, 0.8), cover, cells };
  };
  return { measure, ground, at };
}

export function loadDsm() {
  if (!existsSync(LIDAR_FILE)) return null;
  const buf = gunzipSync(readFileSync(LIDAR_FILE));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const [COLS, ROWS, X0, Z0] = new Float64Array(ab, 0, 4);
  const dsm = new Uint16Array(ab, 32, COLS * ROWS);
  return {
    X0, Z0, COLS, ROWS,
    at(x, z) {
      const c = Math.floor(x - X0), r = Math.floor(z - Z0);
      if (c < 0 || r < 0 || c >= COLS || r >= ROWS) return null;
      const v = dsm[r * COLS + c];
      return v ? ZBASE + v * ZSCALE : null;
    },
  };
}
