// Stage 1: collect every source for one area, untouched, into uva-source-data/<area>/.
//
// Raw responses are written as received (GeoJSON in WGS84 lon/lat, pbf tiles as bytes).
// Nothing here projects, cleans, merges or edits geometry: that is build-inventory.mjs.
// Each dataset gets a row in metadata/source_register.csv.
//
// Usage: node pipeline/fetch-sources.mjs [area]      (default academical-village)
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader as Pbf } from 'pbf';
import { AREAS, FM, VGIN, GES_TILES, areaDir } from './areas.mjs';

const area = process.argv[2] || 'academical-village';
const cfg = AREAS[area];
if (!cfg) throw new Error(`unknown area ${area}`);
const dir = areaDir(area);
const UA = { 'User-Agent': 'uvasim-data-pipeline/1.0 (research; non-commercial)' };
const today = new Date().toISOString().slice(0, 10);
const register = [];
const put = (rel, data) => {
  const u = new URL(rel, dir);
  mkdirSync(new URL('.', u), { recursive: true });
  writeFileSync(u, typeof data === 'string' || data instanceof Uint8Array ? data : JSON.stringify(data));
  return rel;
};
const reg = (row) => register.push({ downloaded: today, ...row });

async function get(url, as = 'json') {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(90_000) });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
      return as === 'json' ? res.json() : new Uint8Array(await res.arrayBuffer());
    } catch (err) {
      if (attempt >= 4) throw err;
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
}

/** Every feature of an ArcGIS layer intersecting the envelope, as one GeoJSON collection. */
async function arcgis(base, { envelope, where = '1=1', fields = '*', page = 1000 } = {}) {
  const features = [];
  for (let offset = 0; ; offset += page) {
    const q = new URLSearchParams({ where, outFields: fields, outSR: '4326', returnGeometry: 'true', f: 'geojson',
      resultOffset: String(offset), resultRecordCount: String(page) });
    if (envelope) {
      q.set('geometry', envelope.join(','));
      q.set('geometryType', 'esriGeometryEnvelope');
      q.set('inSR', '4326');
      q.set('spatialRel', 'esriSpatialRelIntersects');
    }
    const fc = await get(`${base}/query?${q}`);
    if (fc.error) throw new Error(`${base}: ${JSON.stringify(fc.error)}`);
    features.push(...fc.features);
    if (fc.features.length < page && !fc.properties?.exceededTransferLimit) break;
  }
  return { type: 'FeatureCollection', features };
}

// ---- area boundary -> envelope (lon/lat) with margin ----
const bnd = await arcgis(`${FM}/${cfg.boundary.service}`, { where: cfg.boundary.where });
put('boundaries/unesco_boundary.geojson', bnd);
reg({ file: 'boundaries/unesco_boundary.geojson', source: 'UVA Facilities Management GIS (fm-atlas), PublicVisitorMap layer 17 "UNESCO Boundary"',
  url: `${FM}/${cfg.boundary.service}`, crs: 'EPSG:4326 (requested outSR)', coverage: 'Academical Village World Heritage site',
  accuracy: 'not documented', license: 'UVA public map service', use: 'area boundary' });
let [w, s, e, n] = [180, 90, -180, -90];
for (const f of bnd.features) for (const ring of (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates).flat())
  for (const [lon, lat] of ring) { w = Math.min(w, lon); e = Math.max(e, lon); s = Math.min(s, lat); n = Math.max(n, lat); }
const dLat = cfg.marginM / 110540, dLon = cfg.marginM / (111320 * Math.cos((((s + n) / 2) * Math.PI) / 180));
const env = [w - dLon, s - dLat, e + dLon, n + dLat];
console.log(`${area}: envelope ${env.map((v) => v.toFixed(5)).join(', ')}`);

// ---- UVA FM layers ----
const FM_LAYERS = [
  ['buildings/official_footprints/uva_fm_facilities.geojson', 'PublicFacilitiesSearch/MapServer/0', 'University Facilities: official building footprints with facility number, name, year built', 'building footprints (authoritative)'],
  ['landscape/uva_fm_gardens.geojson', 'PublicVisitorMap/MapServer/4', 'Gardens', 'garden outlines and names'],
  ['landscape/uva_fm_trees.geojson', 'PublicVisitorMap/MapServer/78', 'University Trees: grounds tree inventory', 'tree positions, species, DBH, height'],
  ['landscape/uva_fm_furniture.geojson', 'PublicVisitorMap/MapServer/199', 'Outdoor Furniture', 'benches'],
  ['transport/stairs_ramps/uva_fm_stairs.geojson', 'PublicVisitorMap/MapServer/284', 'Stairs', 'stair locations'],
  ['transport/pedestrian_paths/uva_fm_paths_ada.geojson', 'PublicVisitorMap/MapServer/190', 'ADA Accessible Paths', 'walk network'],
  ['transport/pedestrian_paths/uva_fm_paths_barrierfree.geojson', 'PublicVisitorMap/MapServer/191', 'Barrier Free Paths', 'walk network'],
  ['transport/pedestrian_paths/uva_fm_paths_inaccessible.geojson', 'PublicVisitorMap/MapServer/192', 'Inaccessible Paths (have steps)', 'walk network, step counts'],
  ['buildings/uva_fm_entrances.geojson', 'PublicVisitorMap/MapServer/8', 'Accessible Building Entrances', 'door positions'],
  ['terrain/contours/uva_fm_contours_2ft.geojson', 'PublicVisitorMap/MapServer/44', '2 foot Contours', 'terrain check'],
  ['boundaries/uva_fm_precincts.geojson', 'PublicVisitorMap/MapServer/285', 'Precincts', 'region names'],
];
for (const [file, svc, what, use] of FM_LAYERS) {
  const fc = await arcgis(`${FM}/${svc}`, { envelope: env });
  put(file, fc);
  console.log(`  ${file}: ${fc.features.length}`);
  reg({ file, source: `UVA Facilities Management GIS (fm-atlas): ${what}`, url: `${FM}/${svc}`, crs: 'EPSG:4326 (requested outSR)',
    coverage: `${area} envelope`, accuracy: 'not documented', license: 'UVA public map service', use, count: fc.features.length });
}

// ---- Virginia statewide footprints (VGIN / VBMP) ----
{
  const fc = await arcgis(VGIN, { envelope: env, page: 1000 });
  const file = 'buildings/virginia_footprints/vgin_footprints.geojson';
  put(file, fc);
  console.log(`  ${file}: ${fc.features.length}`);
  reg({ file, source: 'VGIN Virginia Building Footprints (locality-supplied, complements VBMP)', url: VGIN, crs: 'EPSG:4326 (requested outSR)',
    coverage: `${area} envelope`, accuracy: 'state: cartographic use, not survey-accurate', license: 'Virginia public data', use: 'footprint cross-check, BLDGHEIGHT / NUMSTORIES', count: fc.features.length });
}

// ---- OpenStreetMap buildings ----
{
  const [W, S, E, N] = env;
  const q = `[out:json][timeout:60];(way["building"](${S},${W},${N},${E});relation["building"](${S},${W},${N},${E});way["building:part"](${S},${W},${N},${E}););out body geom;`;
  let data = null;
  for (const ep of ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']) {
    try {
      const res = await fetch(ep, { method: 'POST', headers: { ...UA, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(q), signal: AbortSignal.timeout(90_000) });
      if (res.ok) { data = await res.json(); break; }
    } catch { /* next mirror */ }
  }
  if (!data) throw new Error('overpass failed');
  const file = 'buildings/osm_footprints/osm_buildings.json';
  put(file, data);
  console.log(`  ${file}: ${data.elements.length}`);
  reg({ file, source: 'OpenStreetMap via Overpass API (raw elements with geometry)', url: 'https://overpass-api.de', crs: 'EPSG:4326',
    coverage: `${area} envelope`, accuracy: 'volunteer, traced from imagery', license: 'ODbL (c) OpenStreetMap contributors', use: 'names, levels, roof tags, building:part', count: data.elements.length });
}

// ---- UVA GES stylised basemap vector tiles: raw pbf + decoded layers ----
{
  const Z = 17, NT = 2 ** Z;
  const tx = (lon) => Math.floor(((lon + 180) / 360) * NT);
  const ty = (lat) => Math.floor(((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * NT);
  const KEEP = ['Building Footprints', 'UVa Buildings Roofs', 'UVa Buildings Roofs - Slate', 'UVa Buildings Roofs - Metal Seam',
    'UVa Buildings - Green Roofs', 'UVa Buildings Glass', 'Walls', 'Structures', 'Steps', 'Sidewalk/Walking Path', 'Landscape_Maintained', 'Bushes'];
  const layers = Object.fromEntries(KEEP.map((k) => [k, []]));
  let tiles = 0, actualZ = Z;
  for (let y = ty(env[3]); y <= ty(env[1]); y++) for (let x = tx(env[0]); x <= tx(env[2]); x++) {
    const buf = await get(`${GES_TILES}${Z}/${y}/${x}.pbf`, 'bytes');
    if (!buf) continue;
    put(`imagery/uva_ges_basemap_tiles/${Z}_${y}_${x}.pbf`, buf);
    tiles++;
    const t = new VectorTile(new Pbf(buf));
    for (const name of KEEP) {
      const l = t.layers[name];
      if (!l) continue;
      for (let i = 0; i < l.length; i++) {
        const f = l.feature(i);
        const g = f.toGeoJSON(x, y, Z);
        g.properties = { ...g.properties, _tile: `${Z}/${y}/${x}` };
        layers[name].push(g);
      }
    }
  }
  for (const [name, feats] of Object.entries(layers)) {
    const file = `buildings/uva_ges_basemap/${name.replace(/[^A-Za-z0-9]+/g, '_')}.geojson`;
    put(file, { type: 'FeatureCollection', features: feats });
    reg({ file, source: `UVA GES stylised basemap vector tiles (VTP_UVABasemap_Stylized), layer "${name}", decoded per tile (features split at tile edges)`,
      url: GES_TILES, crs: 'Web Mercator tiles decoded to EPSG:4326', coverage: `${area} envelope, z${actualZ}, ${tiles} tiles`,
      accuracy: 'cartographic; registered ~1 m NW of 2015 lidar', license: 'UVA public basemap', use: name === 'Building Footprints' ? 'footprint cross-check' : 'landscape / roofs', count: feats.length });
  }
  console.log(`  basemap: ${tiles} tiles, footprints ${layers['Building Footprints'].length}`);
}

// HABS / HALS measured drawings: pipeline/fetch-habs.mjs

// ---- register ----
const cols = ['file', 'source', 'url', 'downloaded', 'crs', 'coverage', 'accuracy', 'license', 'use', 'count'];
const csv = [cols.join(',')].concat(register.map((r) => cols.map((c) => `"${String(r[c] ?? '').replace(/"/g, '""')}"`).join(','))).join('\n');
put('metadata/source_register.csv', csv + '\n');
put('metadata/envelope.json', { area, envelope: env, marginM: cfg.marginM });
console.log(`register: ${register.length} datasets`);
