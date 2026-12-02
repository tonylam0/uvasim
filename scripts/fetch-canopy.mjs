// Real tree positions from aerial imagery: the "god's-eye" reference pass.
//
// Downloads USDA NAIP orthoimagery (public domain, ~0.3–0.6 m) for the campus from
// the USGS National Map, finds tree canopy (leafy texture and autumn or dark-green
// colour, outside OSM buildings and roads), and places one tree per canopy crown,
// sized to the crown. Result: data/canopy-trees.json (cached in the repo), merged
// into public/data/uva-world.json by this script and by fetch-osm.
//
// Usage: npm run fetch-canopy        (DEBUG=1 also writes a mask preview JPEG)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import jpeg from 'jpeg-js';
import { project } from '../src/geo.js';
import { CANOPY_FILE } from './canopy.mjs';

const BBOX = [38.0265, -78.5165, 38.0425, -78.4925]; // s, w, n, e (matches fetch-osm)
const W = 2800; // px across: ~0.75 m per pixel
const [S, Wl, N, E] = BBOX;
const H = Math.round((W * (N - S) * 110540) / ((E - Wl) * 111320 * Math.cos((((N + S) / 2) * Math.PI) / 180)));

const url =
  'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer/exportImage' +
  `?bbox=${Wl},${S},${E},${N}&bboxSR=4326&imageSR=4326&size=${W},${H}` +
  '&format=jpg&compressionQuality=90&interpolation=RSP_BilinearInterpolation&f=image';

console.log(`NAIP ${W}x${H} ...`);
let buf;
for (let i = 0; i < 4 && !buf; i++) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    buf = Buffer.from(await res.arrayBuffer());
  } catch (err) {
    console.warn(`  failed: ${err.message}`);
  }
}
if (!buf) throw new Error('NAIP imagery unavailable, try again later');
const img = jpeg.decode(buf, { useTArray: true, maxMemoryUsageInMB: 1024 });
const px = img.data; // RGBA

// pixel <-> local metres (equirectangular request, so linear in lat/lon)
const toPx = (x, z) => {
  // inverse of project(): lat/lon of local metres, then to pixel
  const lat = 38.0356 - z / 110540;
  const lon = -78.5034 + x / (111320 * Math.cos((38.0356 * Math.PI) / 180));
  return [((lon - Wl) / (E - Wl)) * W, ((N - lat) / (N - S)) * H];
};
const toLocal = (u, v) => project(N - (v / H) * (N - S), Wl + (u / W) * (E - Wl));
const mPerPx = toLocal(1, 0).x - toLocal(0, 0).x;

// ---- exclusion mask from OSM: buildings, roads, paths, parking, water ----
const world = JSON.parse(readFileSync(new URL('../public/data/uva-world.json', import.meta.url)));
const block = new Uint8Array(W * H);
function fillPoly(p, pad = 0) {
  const pts = [];
  for (let i = 0; i < p.length; i += 2) pts.push(toPx(p[i], p[i + 1]));
  let y0 = Infinity, y1 = -Infinity;
  for (const [, y] of pts) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(H - 1, Math.ceil(y1)); y++) {
    const xs = [];
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if (yi > y !== yj > y) xs.push(xi + ((y - yi) * (xj - xi)) / (yj - yi));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2)
      for (let x = Math.max(0, Math.floor(xs[k] - pad)); x <= Math.min(W - 1, Math.ceil(xs[k + 1] + pad)); x++) block[y * W + x] = 1;
  }
}
function strokeLine(p, widthM) {
  const r = widthM / 2 / mPerPx;
  for (let i = 0; i + 3 < p.length; i += 2) {
    const [ax, ay] = toPx(p[i], p[i + 1]), [bx, by] = toPx(p[i + 2], p[i + 3]);
    const steps = Math.ceil(Math.hypot(bx - ax, by - ay));
    for (let s = 0; s <= steps; s++) {
      const cx = ax + ((bx - ax) * s) / Math.max(steps, 1), cy = ay + ((by - ay) * s) / Math.max(steps, 1);
      for (let y = Math.floor(cy - r); y <= cy + r; y++)
        for (let x = Math.floor(cx - r); x <= cx + r; x++)
          if (x >= 0 && y >= 0 && x < W && y < H && (x - cx) ** 2 + (y - cy) ** 2 <= r * r) block[y * W + x] = 1;
    }
  }
}
for (const b of [...world.buildings, ...(world.outlines || [])]) if (b.t !== 'roof') fillPoly(b.p, 1);
for (const a of world.areas) if (a.k === 'parking' || a.k === 'water' || a.k === 'pitch') fillPoly(a.p);
// Trees overhang roads, so only block the carriageway core.
for (const r of world.roads) strokeLine(r.p, r.w * 0.6);
for (const r of world.paths) strokeLine(r.p, r.w * 0.5); // brick walks read as "red leaves"

// ---- canopy classification ----
const lum = new Float32Array(W * H);
for (let i = 0; i < W * H; i++) lum[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
// local contrast (5x5 std dev) via box sums
function boxMean(src, r) {
  const out = new Float32Array(W * H), tmp = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    let s = 0;
    for (let x = -r; x <= r; x++) s += src[y * W + Math.min(W - 1, Math.max(0, x))];
    for (let x = 0; x < W; x++) {
      tmp[y * W + x] = s / (2 * r + 1);
      s += src[y * W + Math.min(W - 1, x + r + 1)] - src[y * W + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < W; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += tmp[Math.min(H - 1, Math.max(0, y)) * W + x];
    for (let y = 0; y < H; y++) {
      out[y * W + x] = s / (2 * r + 1);
      s += tmp[Math.min(H - 1, y + r + 1) * W + x] - tmp[Math.max(0, y - r) * W + x];
    }
  }
  return out;
}
const m1 = boxMean(lum, 2);
const sq = new Float32Array(W * H);
for (let i = 0; i < W * H; i++) sq[i] = lum[i] * lum[i];
const m2 = boxMean(sq, 2);

const canopy = new Float32Array(W * H);
for (let i = 0; i < W * H; i++) {
  if (block[i]) continue;
  const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const sat = mx ? (mx - mn) / mx : 0;
  const std = Math.sqrt(Math.max(m2[i] - m1[i] * m1[i], 0));
  // Shadows on lawns/streets are blue-grey (b > g); canopy is olive or autumn-coloured.
  const shadow = b >= g - 2 && lum[i] < 120;
  const autumn = r > g * 1.02 && sat > 0.22 && r > 70 && std > 7; // red/orange/yellow leaves (brick paving is smooth)
  const olive = g > b + 4 && g >= r * 0.9 && lum[i] < 128; // green crowns (darker than mown lawn)
  const leafy = std > 10 && g > b; // grass is smooth, crowns are clumpy
  let s = 0;
  if (!shadow) {
    if (autumn) s += 0.7;
    if (olive) s += 0.5;
    if (leafy) s += 0.4;
  }
  canopy[i] = s;
}
const smooth = boxMean(canopy, 3);
const mask = new Uint8Array(W * H);
for (let i = 0; i < W * H; i++) mask[i] = !block[i] && smooth[i] > 0.42 ? 1 : 0;

// ---- crowns: distance to edge of canopy, then greedy placement at the deepest points ----
const dist = new Float32Array(W * H).fill(1e9);
for (let i = 0; i < W * H; i++) if (!mask[i]) dist[i] = 0;
// two-pass chamfer distance transform
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const i = y * W + x;
  if (!dist[i]) continue;
  if (x) dist[i] = Math.min(dist[i], dist[i - 1] + 1);
  if (y) dist[i] = Math.min(dist[i], dist[i - W] + 1, x ? dist[i - W - 1] + 1.414 : 1e9, x < W - 1 ? dist[i - W + 1] + 1.414 : 1e9);
}
for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
  const i = y * W + x;
  if (!dist[i]) continue;
  if (x < W - 1) dist[i] = Math.min(dist[i], dist[i + 1] + 1);
  if (y < H - 1) dist[i] = Math.min(dist[i], dist[i + W] + 1, x < W - 1 ? dist[i + W + 1] + 1.414 : 1e9, x ? dist[i + W - 1] + 1.414 : 1e9);
}
const cand = [];
for (let i = 0; i < W * H; i++) if (dist[i] * mPerPx >= 1.8) cand.push(i);
cand.sort((a, b) => dist[b] - dist[a]);
const taken = new Uint8Array(W * H);
const trees = [];
for (const i of cand) {
  if (taken[i]) continue;
  const x = i % W, y = (i / W) | 0;
  // crown radius: distance to canopy edge, capped (big lawn oaks ~9 m)
  const rM = Math.min(Math.max(dist[i] * mPerPx * 1.15, 2.5), 9);
  const rp = Math.ceil((rM * 1.35) / mPerPx);
  for (let yy = y - rp; yy <= y + rp; yy++)
    for (let xx = x - rp; xx <= x + rp; xx++)
      if (xx >= 0 && yy >= 0 && xx < W && yy < H && (xx - x) ** 2 + (yy - y) ** 2 <= rp * rp) taken[yy * W + xx] = 1;
  const p = toLocal(x + 0.5, y + 0.5);
  trees.push(Math.round(p.x * 10) / 10, Math.round(p.z * 10) / 10, Math.round(rM * 10) / 10);
}
console.log(`canopy ${(mask.reduce((a, b) => a + b, 0) / (W * H) * 100).toFixed(1)}% of area -> ${trees.length / 3} trees`);

mkdirSync(new URL('../data/', import.meta.url), { recursive: true });
writeFileSync(CANOPY_FILE, JSON.stringify({ source: 'USDA NAIP via USGS National Map', mPerPx, trees }));
world.canopy = trees;
writeFileSync(new URL('../public/data/uva-world.json', import.meta.url), JSON.stringify(world));
console.log('Wrote data/canopy-trees.json and merged into public/data/uva-world.json');

if (process.env.DEBUG) {
  const out = Buffer.from(px);
  for (let i = 0; i < W * H; i++) {
    if (block[i]) { out[i * 4] *= 0.4; out[i * 4 + 1] *= 0.4; out[i * 4 + 2] *= 0.6; }
    else if (mask[i]) { out[i * 4] = (out[i * 4] + 255) / 2; out[i * 4 + 2] = (out[i * 4 + 2] + 255) / 2; }
  }
  for (let t = 0; t < trees.length; t += 3) {
    const [u, v] = toPx(trees[t], trees[t + 1]);
    for (let k = -2; k <= 2; k++) for (const [dx, dy] of [[k, 0], [0, k]]) {
      const j = (Math.round(v) + dy) * W + Math.round(u) + dx;
      if (j >= 0 && j < W * H) { out[j * 4] = 255; out[j * 4 + 1] = 255; out[j * 4 + 2] = 0; }
    }
  }
  writeFileSync(process.env.DEBUG, jpeg.encode({ data: out, width: W, height: H }, 85).data);
  console.log('mask preview ->', process.env.DEBUG);
}
