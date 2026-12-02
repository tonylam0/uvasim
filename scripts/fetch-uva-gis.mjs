// Fetches UVA Facilities Management's public GIS layers (the ones behind the
// official UVA Visitor Map, fm-atlas.eservices.virginia.edu) and caches them in
// data/uva-gis.json, pre-projected. Then merges them into public/data/uva-world.json:
//   - University Facilities: official building footprints. Used to check OSM
//     placement and to add UVA buildings OSM is missing.
//   - University Trees: the grounds tree inventory (species, trunk diameter).
//     Replaces aerial-imagery crowns wherever the inventory covers.
//   - Outdoor Furniture: real bench locations.
// Usage: npm run fetch-uva-gis   (fetch-osm re-applies the cache automatically)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { project } from '../src/geo.js';
import { applyUvaGis, UVA_GIS_FILE } from './uvagis.mjs';
import { applyCanopy } from './canopy.mjs';

const BASE = 'https://fm-atlas.eservices.virginia.edu/server/rest/services/Public';
const LAYERS = {
  facilities: 'PublicFacilitiesSearch/MapServer/0',
  trees: 'PublicVisitorMap/MapServer/78',
  furniture: 'PublicVisitorMap/MapServer/199',
  // pedestrian network, surveyed by UVA (ADA / barrier-free / inaccessible = has steps)
  pathsAda: 'PublicVisitorMap/MapServer/190',
  pathsFree: 'PublicVisitorMap/MapServer/191',
  pathsStep: 'PublicVisitorMap/MapServer/192',
  stairs: 'PublicVisitorMap/MapServer/284',
  crosswalks: 'PublicVisitorMap/MapServer/29',
  entrances: 'PublicVisitorMap/MapServer/8',
};

const world = JSON.parse(readFileSync(new URL('../public/data/uva-world.json', import.meta.url)));
const [s, w, n, e] = world.bbox;

async function fetchAll(layer, fields) {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const q = new URLSearchParams({
      where: '1=1',
      geometry: `${w},${s},${e},${n}`,
      geometryType: 'esriGeometryEnvelope',
      inSR: '4326',
      spatialRel: 'esriSpatialRelIntersects',
      outFields: fields,
      outSR: '4326',
      returnGeometry: 'true',
      resultOffset: String(offset),
      resultRecordCount: '1000',
      f: 'geojson',
    });
    const res = await fetch(`${BASE}/${layer}/query?${q}`);
    if (!res.ok) throw new Error(`${layer}: HTTP ${res.status}`);
    const fc = await res.json();
    if (fc.error) throw new Error(`${layer}: ${JSON.stringify(fc.error)}`);
    out.push(...fc.features);
    process.stdout.write(`\r${layer}: ${out.length}`);
    if (fc.features.length < 1000) break;
  }
  process.stdout.write('\n');
  return out;
}

const ring = (coords) => {
  const p = [];
  for (const [lon, lat] of coords) {
    const { x, z } = project(lat, lon);
    p.push(Math.round(x * 100) / 100, Math.round(z * 100) / 100);
  }
  if (p.length > 2 && p[0] === p[p.length - 2] && p[1] === p[p.length - 1]) p.length -= 2;
  return p;
};
// polyline: keep every vertex (a closed loop keeps its closing segment)
const line = (coords) => coords.flatMap(([lon, lat]) => {
  const { x, z } = project(lat, lon);
  return [Math.round(x * 100) / 100, Math.round(z * 100) / 100];
});
const pt = (f) => {
  const [lon, lat] = f.geometry.coordinates;
  const { x, z } = project(lat, lon);
  return [Math.round(x * 10) / 10, Math.round(z * 10) / 10];
};

const fac = await fetchAll(LAYERS.facilities, 'FacilityName,FacilityNumber,Status,YearBuilt');
const facilities = [];
for (const f of fac) {
  if (!f.geometry) continue;
  const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
  for (const poly of polys) {
    const p = ring(poly[0]);
    if (p.length < 6) continue;
    const a = f.properties;
    facilities.push({ p, n: a.FacilityName, num: a.FacilityNumber, st: a.Status, yr: a.YearBuilt });
  }
}

const tr = await fetchAll(LAYERS.trees, 'DBH,LeafType,TreeCommonName,Height');
const trees = [];
for (const f of tr) {
  if (!f.geometry) continue;
  const a = f.properties;
  trees.push([...pt(f), a.DBH || 0, a.LeafType || '', a.TreeCommonName || '', a.Height || 0]);
}

const fu = await fetchAll(LAYERS.furniture, 'FurnType');
const furniture = fu.filter((f) => f.geometry).map((f) => [...pt(f), f.properties.FurnType || '']);

// Pedestrian paths: [ring, material, widthInches, stepCount, ramp, layer]. Indoor routes
// (Location like "1143-1" = building-floor) are dropped: only Location "Outside" or blank.
const paths = [];
for (const [key, tag] of [['pathsAda', 'a'], ['pathsFree', 'f'], ['pathsStep', 's']]) {
  for (const f of await fetchAll(LAYERS[key], 'Material,Width,StepCount,Ramp,Location,Closed,Handrails')) {
    if (!f.geometry) continue;
    const a = f.properties;
    if (a.Location && a.Location !== 'Outside') continue;
    const lines = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const l of lines) {
      const p = line(l);
      if (p.length >= 4) paths.push([p, a.Material || '', a.Width || 0, a.StepCount || 0, a.Ramp ? 1 : 0, tag]);
    }
  }
}
const stairs = (await fetchAll(LAYERS.stairs, 'StepCount,Handrails,Location'))
  .filter((f) => f.geometry && (!f.properties.Location || f.properties.Location === 'Outside'))
  .map((f) => [...pt(f), f.properties.StepCount || 0, f.properties.Handrails ? 1 : 0]);
const crosswalks = [];
for (const f of await fetchAll(LAYERS.crosswalks, 'Width')) {
  if (!f.geometry) continue;
  const lines = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates;
  for (const l of lines) crosswalks.push([line(l), f.properties.Width || 0]);
}
const entrances = (await fetchAll(LAYERS.entrances, 'FacilityNumber,Floor,EntranceType'))
  .filter((f) => f.geometry).map((f) => [...pt(f), f.properties.FacilityNumber || '']);
console.log(`paths ${paths.length} (stepped ${paths.filter((p) => p[3] > 0).length}), stairs ${stairs.length}, crosswalks ${crosswalks.length}, entrances ${entrances.length}`);

const count = (arr, k) => arr.reduce((m, v) => ((m[v[k]] = (m[v[k]] || 0) + 1), m), {});
console.log('facility status:', count(facilities, 'st'));
console.log('leaf types:', count(trees, 3));
console.log('furniture types:', count(furniture, 2));

mkdirSync(new URL('../data/', import.meta.url), { recursive: true });
writeFileSync(UVA_GIS_FILE, JSON.stringify({ fetched: new Date().toISOString(), facilities, trees, furniture, paths, stairs, crosswalks, entrances }));
applyCanopy(world); // start from the full imagery set so re-runs are repeatable
const report = applyUvaGis(world, { verbose: true });
writeFileSync(new URL('../public/data/uva-world.json', import.meta.url), JSON.stringify(world));
console.log(report);
console.log('Wrote data/uva-gis.json and merged into public/data/uva-world.json');
