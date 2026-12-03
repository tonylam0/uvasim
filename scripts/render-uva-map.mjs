// Renders UVA's official campus map (UVA GES "VTP_UVABasemap_Stylized", the basemap of the
// FM visitor map at https://experience.arcgis.com/experience/639b06bf0169460fb5d6a1d5048a4ae3,
// web map b0a4f8148ebe4a13889810cba53bdd0a) with its own style, in headless Chrome, over the
// campus (the style's "Boundary" layer, the green UVA area; off-campus pixels are transparent),
// and stitches it onto the sim's local metre grid:
//
//   public/map/tiles/{i}_{j}.webp  level 0: 1024 px tiles at MPP m/px (modal zoomed in, minimap)
//   public/map/l1/{i}_{j}.webp     level 1: 1024 px tiles at MPP*OV m/px
//   public/map/base.webp           level 2: the whole campus at MPP*OV*4 m/px (modal zoomed out)
//   public/map/labels.json         the map's names (buildings, roads, areas) as points in local
//                                  metres; the game draws them as text, so they stay sharp
//   Images carry no text.
//   public/map/meta.json           extent in local metres, so pixel (u,v) = x0 + u*m/px, z0 + v*m/px;
//                                  valid = tiles that hold some campus
//
// Usage: npm run render-map          (fetches tiles from tiles.arcgis.com and maplibre from unpkg)
//        npm run render-map labels   (labels.json only)
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { project } from '../src/geo.js';

const MPP = 0.125, TILE = 1024, MARGIN = 256, OV = 4;
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const OUT = new URL('../public/map/', import.meta.url);
for (const d of ['tiles/', 'l1/']) {
  if (!process.argv[2]) rmSync(new URL(d, OUT), { recursive: true, force: true }); // full run: no stale tiles
  mkdirSync(new URL(d, OUT), { recursive: true });
}

const world = JSON.parse(readFileSync(new URL('../public/data/uva-world.json', import.meta.url)));
const BASE = 'https://tiles.arcgis.com/tiles/lipaMyHWQlV3h6yZ/arcgis/rest/services/VTP_UVABasemap_Stylized/VectorTileServer/';

// The campus shape: "Boundary" polygons from the z13 tiles around Charlottesville, keeping the
// main contiguous area (Central, West and North Grounds, Fontaine) and dropping the small
// outlying parcels to the south-east.
const CAMPUS = [-78.565, 38.015, -78.488, 38.070]; // lon/lat box the main area lies in
async function campusRings() {
  const Z = 13, N = 2 ** Z;
  const tx = (lon) => Math.floor(((lon + 180) / 360) * N);
  const ty = (lat) => Math.floor(((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * N);
  const rings = [];
  for (let x = tx(CAMPUS[0]); x <= tx(CAMPUS[2]); x++) for (let y = ty(CAMPUS[3]); y <= ty(CAMPUS[1]); y++) {
    const r = await fetch(`${BASE}tile/${Z}/${y}/${x}.pbf`);
    if (!r.ok) continue;
    const l = new VectorTile(new PbfReader(new Uint8Array(await r.arrayBuffer()))).layers.Boundary;
    for (let i = 0; l && i < l.length; i++) {
      const g = l.feature(i).toGeoJSON(x, y, Z).geometry;
      for (const poly of g.type === 'Polygon' ? [g.coordinates] : g.coordinates) {
        const ring = poly[0].map(([lon, lat]) => project(lat, lon));
        if (ring.every((p, k) => { const [lon, lat] = poly[0][k]; return lon >= CAMPUS[0] && lon <= CAMPUS[2] && lat >= CAMPUS[1] && lat <= CAMPUS[3]; })) rings.push(ring);
      }
    }
  }
  return rings;
}
const rings = await campusRings();
let bx0 = Infinity, bz0 = Infinity, bx1 = -Infinity, bz1 = -Infinity;
for (const r of rings) for (const p of r) { bx0 = Math.min(bx0, p.x); bz0 = Math.min(bz0, p.z); bx1 = Math.max(bx1, p.x); bz1 = Math.max(bz1, p.z); }
const span = TILE * MPP;
const x0 = Math.floor(bx0 / span) * span, z0 = Math.floor(bz0 / span) * span;
const SHIFT_X = 0.5, SHIFT_Z = 1.0;
const nx = Math.ceil((bx1 - x0) / span), nz = Math.ceil((bz1 - z0) / span);

// tiles touching the campus: a ring vertex inside, or a sample point inside a ring
function inRing(x, z, r) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++)
    if (r[i].z > z !== r[j].z > z && x < ((r[j].x - r[i].x) * (z - r[i].z)) / (r[j].z - r[i].z) + r[i].x) c = !c;
  return c;
}
const todo = [];
for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
  const ax = x0 + i * span, az = z0 + j * span;
  let hit = rings.some((r) => r.some((p) => p.x >= ax && p.x <= ax + span && p.z >= az && p.z <= az + span));
  for (let u = 0; !hit && u <= 4; u++) for (let v = 0; !hit && v <= 4; v++)
    hit = rings.some((r) => inRing(ax + (u * span) / 4, az + (v * span) / 4, r));
  if (hit) todo.push([i, j]);
}
// ---- labels: the style's text layers, as points (roads: midpoint + angle along the line) ----
// k: district (AliasNames _name2), area (_name1), place (_name3), building (big), small
// (small/close-in buildings), road; the modal shows each kind from its own zoom.
async function buildLabels() {
  const Z = 16, N = 2 ** Z;
  const { unproject } = await import('../src/geo.js');
  const t = (x, z) => { const { lat, lon } = unproject(x, z); const r = (lat * Math.PI) / 180;
    return [Math.floor(((lon + 180) / 360) * N), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * N)]; };
  const [xa, ya] = t(x0, z0), [xb, yb] = t(x0 + nx * span, z0 + nz * span);
  const out = [];
  const add = (k, text, x, z, a = 0, len = 0) => {
    text = String(text || '').trim();
    if (!text || text === 'null' || x < x0 || z < z0 || x > x0 + nx * span || z > z0 + nz * span) return;
    out.push({ k, t: text, x: +(x + SHIFT_X).toFixed(1), z: +(z + SHIFT_Z).toFixed(1), ...(k === 'road' ? { a: +a.toFixed(3), len: Math.round(len) } : {}) });
  };
  for (let x = xa; x <= xb; x++) for (let y = ya; y <= yb; y++) {
    const r = await fetch(`${BASE}tile/${Z}/${y}/${x}.pbf`);
    if (!r.ok) continue;
    const L = new VectorTile(new PbfReader(new Uint8Array(await r.arrayBuffer()))).layers;
    const each = (name, fn) => { const l = L[name]; for (let i = 0; l && i < l.length; i++) { const f = l.feature(i); fn(f.properties, f.toGeoJSON(x, y, Z).geometry); } };
    const pt = (g) => { const c = g.type === 'Point' ? g.coordinates : g.type === 'MultiPoint' ? g.coordinates[0] : null; return c && project(c[1], c[0]); };
    each('Building View Labels - Big/label', (p, g) => { const q = pt(g); if (q) add(p._label_class === 0 ? 'building' : 'small', p._name, q.x, q.z); });
    each('Building View Labels - Small/label', (p, g) => { const q = pt(g); if (q) add('small', p._name, q.x, q.z); });
    each('Facilities Under Construction/label', (p, g) => { const q = pt(g); if (q) add('small', p._name, q.x, q.z); });
    each('AliasNames', (p, g) => { const q = pt(g); if (!q) return;
      if (p._label_class2 === 2) add('district', p._name2, q.x, q.z);
      if (p._label_class1 === 1) add('area', p._name1, q.x, q.z);
      if (p._label_class3 === 3) add('place', p._name3, q.x, q.z); });
    each('UVA_RCL_For Labels/label', (p, g) => {
      for (const line of g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []) {
        const P = line.map(([lon, lat]) => project(lat, lon));
        let len = 0; for (let i = 1; i < P.length; i++) len += Math.hypot(P[i].x - P[i - 1].x, P[i].z - P[i - 1].z);
        if (len < 40) continue;
        let h = len / 2;
        for (let i = 1; i < P.length; i++) {
          const d = Math.hypot(P[i].x - P[i - 1].x, P[i].z - P[i - 1].z);
          if (h <= d) { const u = h / d; add('road', p._name, P[i - 1].x + (P[i].x - P[i - 1].x) * u, P[i - 1].z + (P[i].z - P[i - 1].z) * u, Math.atan2(P[i].z - P[i - 1].z, P[i].x - P[i - 1].x), len); break; }
          h -= d;
        }
      }
    });
  }
  // tile buffers repeat features: one label per name per neighbourhood (roads may repeat far apart)
  const kept = [];
  for (const l of out.sort((a, b) => (b.len || 0) - (a.len || 0)))
    if (!kept.some((k) => k.t === l.t && k.k === l.k && Math.hypot(k.x - l.x, k.z - l.z) < (l.k === 'road' ? 250 : l.k === 'district' || l.k === 'area' ? 400 : 60))) kept.push(l);
  // campus only (the images are cut to it), and small/close-in duplicates of big-building names
  const onCampus = (l) => rings.some((r) => inRing(l.x, l.z, r));
  const final = kept.filter((l) => onCampus(l) &&
    !(l.k === 'small' && kept.some((k) => k.k === 'building' && k.t === l.t && Math.hypot(k.x - l.x, k.z - l.z) < 80)));
  kept.length = 0; kept.push(...final);
  writeFileSync(new URL('labels.json', OUT), JSON.stringify(kept));
  const n = {}; for (const l of kept) n[l.k] = (n[l.k] || 0) + 1;
  console.log('labels:', JSON.stringify(n));
}
await buildLabels();
if (process.argv[2] === 'labels') process.exit(0);

const cfg = { tile: TILE, margin: MARGIN, mpp: MPP, x0, z0, nx, nz, ovDiv: OV, origin: world.origin, todo };
console.log(`x0 ${x0} z0 ${z0}; ${rings.length} campus rings; ${nx}x${nz} grid of ${span} m tiles at ${MPP} m/px, ${todo.length} touch campus`);

const page = readFileSync(new URL('render-uva-map.html', import.meta.url));
let chrome, saved = 0, valid = { valid: [], valid1: [] };
const server = createServer((req, res) => {
  res.setHeader('cache-control', 'no-store'); // the Chrome profile persists between runs
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    if (req.url.startsWith('/save/')) {
      const rel = req.url.slice(6);
      if (!/^((tiles|l1)\/\d+_\d+|base)\.webp$/.test(rel)) { res.writeHead(400).end(); return; }
      writeFileSync(new URL(rel, OUT), body);
      if (++saved % 20 === 0) console.log(`  ${saved} images`);
    } else if (req.url === '/valid') valid = JSON.parse(body.toString());
    else if (req.url === '/log') console.log('page:', body.toString());
    else if (req.url === '/config') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(cfg)); return; }
    else if (req.url === '/done') {
      res.end();
      if (!process.argv[2]) writeFileSync(new URL('meta.json', OUT), JSON.stringify({
        source: 'UVA GES VTP_UVABasemap_Stylized (FM visitor map basemap), rendered with its own style',
        url: 'https://experience.arcgis.com/experience/639b06bf0169460fb5d6a1d5048a4ae3',
        rendered: new Date().toISOString().slice(0, 10),
        x0: x0 + SHIFT_X, z0: z0 + SHIFT_Z, mpp: MPP, tile: TILE, nx, nz, l1Mpp: MPP * OV, nx1: Math.ceil(nx / OV), nz1: Math.ceil(nz / OV), baseMpp: MPP * OV * 4,
        ...valid, // tiles holding some campus (levels 0 and 1); everything off campus is transparent
      }, null, 1));
      console.log(`done: ${saved} images in public/map/`);
      chrome?.kill();
      server.close();
      return;
    } else if (req.url.startsWith('/?') || req.url === '/') { res.setHeader('content-type', 'text/html'); res.end(page); return; }
    res.end();
  });
});
server.listen(0, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${server.address().port}/?v=${Date.now()}&${process.argv[2] || ''}`;
  chrome = spawn(CHROME, ['--headless=new', '--use-angle=metal', '--enable-gpu', `--user-data-dir=${new URL('../node_modules/.cache/render-map-chrome', import.meta.url).pathname}`,
    '--window-size=1600,1600', url], { stdio: 'ignore' });
});
