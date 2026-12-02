// Downloads the USGS 3DEP lidar point cloud over the campus (VA_ChesapeakeBaySouth_2015,
// public Entwine Point Tiles on AWS), rasterises it to a 1 m surface model and caches it
// in data/lidar-dsm.bin.gz. Then measures every building's eave and roof height from it
// (scripts/lidar.mjs) and writes them into public/data/uva-world.json.
// Usage: npm run fetch-lidar   (fetch-osm re-applies the cache automatically)
//
// The survey only classifies ground (2) vs everything else (1), so the raster keeps the
// highest non-ground SINGLE return per cell (solid surfaces: roofs, not foliage).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createLazPerf } from 'laz-perf';
import { project } from '../src/geo.js';
import { applyLidar, LIDAR_FILE, ZBASE, ZSCALE } from './lidar.mjs';

const EPT = 'https://s3-us-west-2.amazonaws.com/usgs-lidar-public/VA_ChesapeakeBaySouth_2015/';
const worldUrl = new URL('../public/data/uva-world.json', import.meta.url);
const world = JSON.parse(readFileSync(worldUrl));
const [s, w, n, e] = world.bbox;

// ---- raster over the world bbox, local metres (x east, z south), 1 m cells ----
const nw = project(n, w), se = project(s, e);
const X0 = Math.floor(nw.x), Z0 = Math.floor(nw.z);
const COLS = Math.ceil(se.x) - X0, ROWS = Math.ceil(se.z) - Z0;
const top = new Float32Array(COLS * ROWS).fill(-Infinity);

// ---- EPT octree: nodes intersecting the bbox (in EPSG:3857) ----
const R = 6378137;
const mx = (lon) => (lon * Math.PI / 180) * R;
const my = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * R;
const inv = (x, y) => [(Math.atan(Math.exp(y / R)) * 360) / Math.PI - 90, (x / R) * 180 / Math.PI]; // lat, lon
const BX0 = mx(w), BX1 = mx(e), BY0 = my(s), BY1 = my(n);
const meta = await (await fetch(EPT + 'ept.json')).json();
const B = meta.bounds, size0 = B[3] - B[0];

const nodes = [];
async function walk(hkey) {
  const h = await (await fetch(EPT + 'ept-hierarchy/' + hkey + '.json')).json();
  const sub = [];
  for (const [k, count] of Object.entries(h)) {
    const [d, x, y] = k.split('-').map(Number);
    const sz = size0 / 2 ** d, x0 = B[0] + x * sz, y0 = B[1] + y * sz;
    if (x0 > BX1 || x0 + sz < BX0 || y0 > BY1 || y0 + sz < BY0) continue;
    if (count === -1) sub.push(k);
    else if (count > 0) nodes.push(k);
  }
  for (const k of sub) await walk(k);
}
await walk('0-0-0-0');
console.log(`${nodes.length} lidar tiles intersect the campus`);

const L = await createLazPerf();
let points = 0, kept = 0, bytes = 0, done = 0;
function decode(buf) {
  const fp = L._malloc(buf.length);
  L.HEAPU8.set(buf, fp);
  const zip = new L.LASZip();
  zip.open(fp, buf.length);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const fmt = buf[104] & 0x3f;
  const sc = [dv.getFloat64(131, true), dv.getFloat64(139, true), dv.getFloat64(147, true)];
  const of = [dv.getFloat64(155, true), dv.getFloat64(163, true), dv.getFloat64(171, true)];
  const cnt = zip.getCount(), pl = zip.getPointLength();
  const dp = L._malloc(pl);
  for (let i = 0; i < cnt; i++) {
    zip.getPoint(dp);
    const v = new DataView(L.HEAPU8.buffer, dp, pl);
    const cls = fmt >= 6 ? v.getUint8(16) : v.getUint8(15) & 31;
    points++;
    if (cls === 2 || cls === 7 || cls === 18 || cls === 8) continue; // ground, noise, model key
    // Solid surfaces (roofs) return the pulse once; foliage splits it into several
    // returns. Single returns only, so trees overhanging a house don't raise its roof.
    const rb = v.getUint8(14), nret = fmt >= 6 ? rb >> 4 : (rb >> 3) & 7;
    if (nret > 1) continue;
    const x = v.getInt32(0, true) * sc[0] + of[0], y = v.getInt32(4, true) * sc[1] + of[1];
    if (x < BX0 || x > BX1 || y < BY0 || y > BY1) continue;
    const [lat, lon] = inv(x, y);
    const p = project(lat, lon);
    const c = Math.floor(p.x - X0), r = Math.floor(p.z - Z0);
    if (c < 0 || r < 0 || c >= COLS || r >= ROWS) continue;
    const zz = v.getInt32(8, true) * sc[2] + of[2];
    const k = r * COLS + c;
    if (zz > top[k]) top[k] = zz;
    kept++;
  }
  L._free(dp);
  zip.delete();
  L._free(fp);
}

// download in parallel, decode one at a time (the wasm decoder is single-threaded)
let next = 0;
const queue = [];
async function fetcher() {
  while (next < nodes.length) {
    const k = nodes[next++];
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await fetch(EPT + 'ept-data/' + k + '.laz', { signal: AbortSignal.timeout(60_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = new Uint8Array(await res.arrayBuffer());
        bytes += buf.length;
        decode(buf);
        done++;
        if (done % 20 === 0) process.stdout.write(`\r${done}/${nodes.length} tiles, ${(bytes / 1e6) | 0} MB, ${(kept / 1e6).toFixed(1)}M points kept`);
        break;
      } catch (err) {
        if (attempt >= 4) throw new Error(`${k}: ${err.message}`);
        await new Promise((r) => setTimeout(r, 2000 * attempt));
      }
    }
  }
}
await Promise.all(Array.from({ length: 12 }, fetcher));
process.stdout.write('\n');
console.log(`${points.toLocaleString()} points read, ${kept.toLocaleString()} non-ground inside the campus`);

// ---- cache: header + Uint16 heights (0 = no return) ----
const q = new Uint16Array(COLS * ROWS);
let filled = 0;
for (let i = 0; i < q.length; i++) {
  if (top[i] === -Infinity) continue;
  q[i] = Math.max(1, Math.min(65535, Math.round((top[i] - ZBASE) / ZSCALE)));
  filled++;
}
const header = new Float64Array([COLS, ROWS, X0, Z0]);
mkdirSync(new URL('../data/', import.meta.url), { recursive: true });
writeFileSync(LIDAR_FILE, gzipSync(Buffer.concat([Buffer.from(header.buffer), Buffer.from(q.buffer)])));
console.log(`Surface model ${COLS}x${ROWS} m, ${((filled / q.length) * 100).toFixed(0)}% of cells have a non-ground return -> data/lidar-dsm.bin.gz`);

console.log(applyLidar(world, { verbose: true }));
writeFileSync(worldUrl, JSON.stringify(world));
console.log('Updated public/data/uva-world.json');
