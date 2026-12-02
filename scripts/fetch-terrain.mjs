// Downloads a USGS 3DEP elevation grid covering the campus and bakes it into
// public/data/uva-terrain.bin (compact heightmap, local metres).
// Usage: npm run fetch-terrain
//
// File layout (little-endian):
//   Float32[8] header: cols, rows, x0, z0, dx, dz, baseElev, scale
//   Uint16[cols*rows]: height = baseElev + value * scale, row 0 = north
// Sample (c, r) sits at local x = x0 + c*dx, z = z0 + r*dz (metres, origin = Rotunda).
import { writeFile, mkdir } from 'node:fs/promises';
import { fromArrayBuffer } from 'geotiff';
import { project } from '../src/geo.js';

const PAD = 0.0045; // ~400 m of extra terrain beyond the OSM area
const BBOX = [38.0265 - PAD, -78.5165 - PAD, 38.0425 + PAD, -78.4925 + PAD]; // s, w, n, e
const CELL = 3; // metres per sample

const sw = project(BBOX[0], BBOX[1]);
const ne = project(BBOX[2], BBOX[3]);
const widthM = ne.x - sw.x, heightM = sw.z - ne.z;
const cols = Math.round(widthM / CELL), rows = Math.round(heightM / CELL);

const url =
  'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage?' +
  new URLSearchParams({
    bbox: `${BBOX[1]},${BBOX[0]},${BBOX[3]},${BBOX[2]}`,
    bboxSR: '4326',
    imageSR: '4326',
    size: `${cols},${rows}`,
    format: 'tiff',
    pixelType: 'F32',
    interpolation: 'RSP_BilinearInterpolation',
    f: 'image',
  });

async function download() {
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      console.log(`Requesting ${cols}x${rows} 3DEP grid (attempt ${attempt}) ...`);
      const res = await fetch(url, { headers: { 'User-Agent': 'uvasim/0.1' }, signal: AbortSignal.timeout(120_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      if (buf.byteLength < cols * rows * 2) throw new Error(`short response (${buf.byteLength} bytes)`);
      return buf;
    } catch (err) {
      console.warn(`  failed: ${err.message}`);
      await new Promise((r) => setTimeout(r, 5000 * attempt));
    }
  }
  throw new Error('3DEP download failed. Try again later.');
}

const tiff = await fromArrayBuffer(await download());
const image = await tiff.getImage();
const [raster] = await image.readRasters();
if (image.getWidth() !== cols || image.getHeight() !== rows) throw new Error('unexpected raster size');

// Fill nodata holes with the mean of valid neighbours (rare; keeps the mesh sane).
let min = Infinity, max = -Infinity;
for (const v of raster) if (v > -1000 && v < 10000) { if (v < min) min = v; if (v > max) max = v; }
for (let i = 0; i < raster.length; i++) if (!(raster[i] > -1000 && raster[i] < 10000)) raster[i] = min;

const scale = 0.02; // 2 cm steps; 65535 * 0.02 = 1310 m range
const data = new Uint16Array(cols * rows);
for (let i = 0; i < raster.length; i++) data[i] = Math.round((raster[i] - min) / scale);

const dx = widthM / cols, dz = heightM / rows;
const header = new Float32Array([cols, rows, sw.x + dx / 2, ne.z + dz / 2, dx, dz, min, scale]);
const out = Buffer.concat([Buffer.from(header.buffer), Buffer.from(data.buffer)]);
await mkdir(new URL('../public/data/', import.meta.url), { recursive: true });
await writeFile(new URL('../public/data/uva-terrain.bin', import.meta.url), out);
console.log(
  `Baked ${cols}x${rows} terrain (${dx.toFixed(2)} m cells), elevation ${min.toFixed(1)}–${max.toFixed(1)} m ` +
    `-> public/data/uva-terrain.bin (${(out.length / 1024) | 0} KB)`,
);
