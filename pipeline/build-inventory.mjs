// Stage 2: one master building inventory for an area, plus a validation report.
//
// Geometric truth (never edited by later stages):
//   footprint   UVA FM "University Facilities" polygon (UVA GES, authoritative), all rings.
//   position    that polygon, projected with src/geo.js (one transform for everything).
//   base        lidar-era bare-earth terrain under the footprint.
//   height      lidar 2015 DSM over the footprint (measured), else VGIN / OSM (estimated).
// Cross-checks (reported, never silently merged): UVA GES basemap footprints, VGIN state
// footprints, OpenStreetMap. Each FM building gets IoU, centroid shift, area and
// orientation difference against each; disagreements are flagged, not "fixed".
//
// Appearance hints (System B, may not move anything): archetype, roof material, names.
//
// Output: public/data/areas/<area>.json and reports/<area>-validation.md
// Usage:  node pipeline/build-inventory.mjs [area]
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { project } from '../src/geo.js';
import { lidarSampler } from '../scripts/lidar.mjs';
import { AREAS, areaDir } from './areas.mjs';

const area = process.argv[2] || 'academical-village';
const cfg = AREAS[area];
const dir = areaDir(area);
const read = (rel) => JSON.parse(readFileSync(new URL(rel, dir)));
const r2 = (v) => Math.round(v * 100) / 100;

// ---------- documented roofs (HABS measured drawings / data pages) ----------
// Lidar measures the TOP of a roof well (the ridge) but its eave sampling assumes walls with
// a flat roof line, which over-reads a low hipped roof. Where a HABS record documents the roof,
// its shape and rise (pitch x half-span, read at the drawing's scale bar) are used and the eave
// is derived as lidar ridge - documented rise. Keyed by UVA FM facility number.
//   ridge: 'across'  ridge runs across the Range (perpendicular to the Lawn axis)
const DOCUMENTED_ROOF = {
  '0002': { shape: 'hipped', rise: 2.44, pitch: 23.5, src: 'HABS VA-193-N (LoC va1520) sheet 6, north elevation: hipped roof, 23.5 deg, 8\'-0" rise' },
  '0006': { shape: 'gabled', rise: 2.6, pitch: 25.4, ridge: 'across', src: 'HABS VA-193-J (LoC va1301) sheets 4-5: pedimented gables east and west, 25.4 deg, 8\'-6" rise' },
  '0010': { shape: 'hipped', rise: 2.46, pitch: 23, peak: 8.92, src: 'HABS VA-193-M (LoC va1468) data p.6: "roof of 23 degree slope ... slate"; front 38\'-1"; 29\'-3" grade to peak' },
};

// ---------- geometry helpers (flat [x,z,x,z...] rings, local metres, x east, z south) ----------
const ringOf = (coords) => {
  const p = [];
  for (const [lon, lat] of coords) { const q = project(lat, lon); p.push(r2(q.x), r2(q.z)); }
  if (p.length > 2 && p[0] === p[p.length - 2] && p[1] === p[p.length - 1]) p.length -= 2;
  return p;
};
const polysOf = (geom) => !geom ? [] : geom.type === 'Polygon' ? [geom.coordinates.map(ringOf)]
  : geom.type === 'MultiPolygon' ? geom.coordinates.map((pl) => pl.map(ringOf)) : [];
const signedArea = (p) => { let a = 0; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) a += p[j] * p[i + 1] - p[i] * p[j + 1]; return a / 2; };
const polyArea = (rings) => Math.abs(signedArea(rings[0])) - rings.slice(1).reduce((s, r) => s + Math.abs(signedArea(r)), 0);
const bboxOf = (rings) => {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const p of rings) for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); z0 = Math.min(z0, p[i + 1]); z1 = Math.max(z1, p[i + 1]); }
  return { x0, x1, z0, z1 };
};
function inRing(x, z, p) {
  let inside = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const xi = p[i], zi = p[i + 1], xj = p[j], zj = p[j + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
const inPoly = (x, z, rings) => rings.reduce((acc, r) => (inRing(x, z, r) ? !acc : acc), false); // even-odd
const overlaps = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1;
/** Length-weighted dominant edge direction, degrees in [0, 90). */
function orientation(p) {
  let sx = 0, sy = 0;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const dx = p[i] - p[j], dz = p[i + 1] - p[j + 1], L = Math.hypot(dx, dz);
    const a = Math.atan2(dz, dx) * 4; // 4x: folds 90-degree symmetry
    sx += L * Math.cos(a); sy += L * Math.sin(a);
  }
  return ((((Math.atan2(sy, sx) / 4) * 180) / Math.PI) + 90) % 90;
}
/** Narrowest width of the ring across its dominant orientation. */
function minWidth(p) {
  const a = (orientation(p) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (let i = 0; i < p.length; i += 2) { const u = p[i] * c + p[i + 1] * s, v = -p[i] * s + p[i + 1] * c; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
  return Math.min(u1 - u0, v1 - v0);
}
const angDiff = (a, b) => { const d = Math.abs(a - b) % 90; return Math.min(d, 90 - d); };

/** Raster comparison of polygon set A vs union of set B at RES m. */
const RES = 0.25;
function compare(A, Bs) {
  const bb = bboxOf(A.concat(...Bs));
  let inA = 0, inB = 0, both = 0, cxA = 0, czA = 0, cxB = 0, czB = 0;
  const bbs = Bs.map(bboxOf);
  for (let x = bb.x0 + RES / 2; x < bb.x1; x += RES) for (let z = bb.z0 + RES / 2; z < bb.z1; z += RES) {
    const a = inPoly(x, z, A);
    let b = false;
    for (let k = 0; k < Bs.length && !b; k++) if (x >= bbs[k].x0 && x <= bbs[k].x1 && z >= bbs[k].z0 && z <= bbs[k].z1 && inPoly(x, z, Bs[k])) b = true;
    if (a) { inA++; cxA += x; czA += z; }
    if (b) { inB++; cxB += x; czB += z; }
    if (a && b) both++;
  }
  const c = RES * RES;
  return { iou: both / Math.max(1, inA + inB - both), areaA: inA * c, areaB: inB * c, overlap: both * c,
    dx: inB && inA ? cxB / inB - cxA / inA : null, dz: inB && inA ? czB / inB - czA / inA : null };
}
const fracInside = (P, A) => { // share of P's area inside A (coarse 0.5 m)
  const bb = bboxOf(P); let n = 0, k = 0;
  for (let x = bb.x0 + 0.25; x < bb.x1; x += 0.5) for (let z = bb.z0 + 0.25; z < bb.z1; z += 0.5) if (inPoly(x, z, P)) { n++; if (inPoly(x, z, A)) k++; }
  return n ? k / n : 0;
};

// ---------- load sources ----------
let boundary = polysOf(read('boundaries/unesco_boundary.geojson').features[0].geometry);
const inArea = (x, z) => boundary.some((rings) => inPoly(x, z, rings));
const centroid = (rings) => { const bb = bboxOf(rings); let n = 0, sx = 0, sz = 0;
  for (let x = bb.x0 + 0.25; x < bb.x1; x += 0.5) for (let z = bb.z0 + 0.25; z < bb.z1; z += 0.5) if (inPoly(x, z, rings)) { n++; sx += x; sz += z; }
  return n ? [sx / n, sz / n] : [(bb.x0 + bb.x1) / 2, (bb.z0 + bb.z1) / 2]; };

const fm = [];
for (const f of read('buildings/official_footprints/uva_fm_facilities.geojson').features) {
  const parts = polysOf(f.geometry);
  parts.forEach((rings, k) => {
    const a = f.properties;
    fm.push({ rings, num: a.FacilityNumber, name: a.FacilityName, status: a.Status, year: a.YearBuilt, addr: a.FullAddress,
      part: parts.length > 1 ? k + 1 : 0, history: a.history || null, image: a.ImageURL || null });
  });
}
const vgin = read('buildings/virginia_footprints/vgin_footprints.geojson').features.flatMap((f) =>
  polysOf(f.geometry).map((rings) => ({ rings, h: f.properties.BLDGHEIGHT, st: f.properties.NUMSTORIES, id: f.properties.OBJECTID, src: f.properties.DATASOURCENAME })));
const osmRaw = read('buildings/osm_footprints/osm_buildings.json').elements;
const osm = [];
for (const e of osmRaw) {
  if (e.type === 'way' && e.geometry) osm.push({ rings: [ringOf(e.geometry.map((g) => [g.lon, g.lat]))], tags: e.tags || {}, id: `way/${e.id}` });
  if (e.type === 'relation' && e.members) {
    const outer = e.members.filter((m) => m.role === 'outer' && m.geometry).map((m) => ringOf(m.geometry.map((g) => [g.lon, g.lat])));
    const inner = e.members.filter((m) => m.role === 'inner' && m.geometry).map((m) => ringOf(m.geometry.map((g) => [g.lon, g.lat])));
    for (const o of outer) osm.push({ rings: [o, ...inner], tags: e.tags || {}, id: `relation/${e.id}` });
  }
}
const osmBuildings = osm.filter((o) => o.tags.building && !o.tags['building:part'] && o.rings[0].length >= 6);
const osmParts = osm.filter((o) => o.tags['building:part']);
const ges = read('buildings/uva_ges_basemap/Building_Footprints.geojson').features.flatMap((f) => polysOf(f.geometry).map((rings) => ({ rings })));
const roofLayers = { slate: 'UVa_Buildings_Roofs_Slate', metal: 'UVa_Buildings_Roofs_Metal_Seam', green: 'UVa_Buildings_Green_Roofs', glass: 'UVa_Buildings_Glass' };
const roofs = Object.entries(roofLayers).flatMap(([kind, file]) => existsSync(new URL(`buildings/uva_ges_basemap/${file}.geojson`, dir))
  ? read(`buildings/uva_ges_basemap/${file}.geojson`).features.flatMap((f) => polysOf(f.geometry).map((rings) => ({ rings, kind }))) : []);
for (const S of [vgin, osmBuildings, osmParts, ges, roofs]) for (const s of S) s.bb = bboxOf(s.rings);

const lidar = lidarSampler();
if (!lidar) console.warn('no lidar cache: heights will be estimated only');

// ---------- registration: one global shift of the UVA FM (NAD83) footprints onto the lidar ----------
// The facility polygons are served in NAD83-based coordinates; reprojected to WGS84 without a
// datum transformation they land ~1 m off the 2015 lidar (and OSM, traced from imagery).
// Measure the shift instead of assuming it: for each candidate (sx, sz) score how sharply the
// lidar surface steps up across every footprint edge (inside high, outside low).
function registration(polys) {
  const samples = [];
  for (const rings of polys) {
    const p = rings[0];
    for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
      const ax = p[j], az = p[j + 1], ex = p[i] - ax, ez = p[i + 1] - az, L = Math.hypot(ex, ez);
      if (L < 3) continue;
      const nx = ez / L, nz = -ex / L; // right-hand normal; sign fixed below per ring
      const sgn = signedArea(p) > 0 ? 1 : -1;
      for (let t = 0.5; t < L - 0.5; t += 1) samples.push([ax + (ex * t) / L, az + (ez * t) / L, nx * sgn, nz * sgn]);
    }
  }
  let best = { sx: 0, sz: 0, score: -Infinity };
  const score = (sx, sz) => { let s = 0; for (const [x, z, nx, nz] of samples) { const a = lidar.at(x + sx - nx * 1.2, z + sz - nz * 1.2), b = lidar.at(x + sx + nx * 1.2, z + sz + nz * 1.2); if (a && b) s += Math.sign(a - b) * Math.min(4, Math.abs(a - b)); } return s / samples.length; };
  for (let sx = -2.5; sx <= 2.5; sx += 0.25) for (let sz = -2.5; sz <= 2.5; sz += 0.25) { const v = score(sx, sz); if (v > best.score) best = { sx, sz, score: v }; }
  const c = best; for (let sx = c.sx - 0.25; sx <= c.sx + 0.25; sx += 0.05) for (let sz = c.sz - 0.25; sz <= c.sz + 0.25; sz += 0.05) { const v = score(sx, sz); if (v > best.score) best = { sx, sz, score: v }; }
  return { sx: r2(best.sx), sz: r2(best.sz), score: r2(best.score), zero: r2(score(0, 0)), samples: samples.length };
}
const shiftRings = (rings, sx, sz) => rings.map((p) => p.map((v, i) => r2(v + (i % 2 ? sz : sx))));
const REG = lidar ? registration(fm.filter((b) => b.year && b.year < 2015).map((b) => b.rings)) : { sx: 0, sz: 0 };
console.log(`registration UVA FM -> lidar: shift x ${REG.sx} m, z ${REG.sz} m (edge contrast ${REG.zero} -> ${REG.score})`);
for (const b of fm) b.rings = shiftRings(b.rings, REG.sx, REG.sz);
boundary = boundary.map((rings) => shiftRings(rings, REG.sx, REG.sz));
const VREG = lidar ? registration(vgin.map((v) => v.rings)) : { sx: 0, sz: 0 };
console.log(`registration VGIN -> lidar: shift x ${VREG.sx} m, z ${VREG.sz} m`);
for (const v of vgin) { v.rings = shiftRings(v.rings, VREG.sx, VREG.sz); v.bb = bboxOf(v.rings); }
for (const g of ges) { g.rings = shiftRings(g.rings, REG.sx, REG.sz); g.bb = bboxOf(g.rings); }
for (const r of roofs) { r.rings = shiftRings(r.rings, REG.sx, REG.sz); r.bb = bboxOf(r.rings); }

// ---------- per building ----------
const SOURCES = { ges: ges, vgin, osm: osmBuildings };
const buildings = [];
const used = { ges: new Set(), vgin: new Set(), osm: new Set() };
for (const b of fm) {
  const [cx, cz] = centroid(b.rings);
  if (!inArea(cx, cz)) continue;
  b.bb = bboxOf(b.rings);
  const rec = {
    id: `uva-fm-${b.num}${b.part ? `-p${b.part}` : ''}`,
    num: b.num, name: b.name, year: b.year || null, status: b.status,
    footprint: { rings: b.rings, source: 'uva-fm-facilities', area: r2(polyArea(b.rings)), centroid: [r2(cx), r2(cz)], orientation: r2(orientation(b.rings[0])), holes: b.rings.length - 1 },
    checks: {}, flags: [],
  };
  for (const [key, S] of Object.entries(SOURCES)) {
    const cands = S.map((s, i) => [s, i]).filter(([s]) => overlaps(s.bb, b.bb)).filter(([s]) => fracInside(s.rings, b.rings) > 0.3 || fracInside(b.rings, s.rings) > 0.3);
    if (!cands.length) { rec.checks[key] = { match: false }; rec.flags.push(`no ${key} footprint`); continue; }
    cands.forEach(([, i]) => used[key].add(i));
    const c = compare(b.rings, cands.map(([s]) => s.rings));
    const ori = key === 'ges' ? null : r2(angDiff(orientation(b.rings[0]), orientation(cands.sort((p, q) => polyArea(q[0].rings) - polyArea(p[0].rings))[0][0].rings[0])));
    rec.checks[key] = { match: true, pieces: cands.length, iou: r2(c.iou), dCentroid: r2(Math.hypot(c.dx, c.dz)), dx: r2(c.dx), dz: r2(c.dz), dArea: r2((c.areaB - c.areaA) / c.areaA), dAngle: ori };
    if (key === 'vgin') { const v = cands[0][0]; rec.checks.vgin.height = v.h ?? null; rec.checks.vgin.stories = v.st ?? null; }
    if (key === 'osm') {
      const best = cands.map(([s]) => s).sort((p, q) => compare(b.rings, [q.rings]).iou - compare(b.rings, [p.rings]).iou)[0];
      rec.checks.osm.id = best.id;
      rec.osm = Object.fromEntries(Object.entries(best.tags).filter(([k]) => /^(name|height|building|building:levels|roof:|building:material|building:colour|wikidata|wikipedia|start_date|architect|historic|heritage)/.test(k)));
    }
  }
  // flags: authoritative vs cross-checks
  const g = rec.checks.ges, v = rec.checks.vgin;
  if (g.match && g.iou < 0.8) rec.flags.push(`GES basemap disagrees (IoU ${g.iou})`);
  if (v.match && v.iou < 0.7) rec.flags.push(`VGIN disagrees (IoU ${v.iou})`);
  if (g.match && g.dCentroid > 1.5) rec.flags.push(`GES centroid ${g.dCentroid} m off`);

  // height: measured > mapped > estimated, kept separately
  const L = lidar?.measure(b.rings[0]);
  const mapped = rec.osm?.height ? parseFloat(rec.osm.height) : null;
  const levels = rec.osm?.['building:levels'] ? parseFloat(rec.osm['building:levels']) : v.stories || null;
  rec.base = L ? r2(L.gMax) : null;
  rec.baseMin = L ? r2(L.gMin) : null;
  if (L && L.eave != null) {
    let rise = L.ridge - L.eave;
    const maxRise = 0.55 * minWidth(b.rings[0]); // a ~48 degree hip at most; more is tree canopy
    if (rise > maxRise && rise > 2.2) { rec.flags.push(`ridge ${r2(rise)} m above eave exceeds roof geometry (canopy over roof?): clamped to ${r2(maxRise)}`); L.ridge = L.eave + maxRise; rise = maxRise; rec._canopy = true; }
    rec._rise = rise;
    const pitched = rise > 2.2 || /hipped|gabled|pyramidal/.test(rec.osm?.['roof:shape'] || '');
    rec.height = { eave: r2((pitched ? L.eave : L.flat) - L.gMax), ridge: r2(L.ridge - L.gMax), source: 'lidar-2015-dsm', confidence: 'measured', cover: r2(L.cover) };
    rec.roof = { shape: rec.osm?.['roof:shape'] || (pitched ? 'hipped' : 'flat'), rise: pitched ? r2(Math.min(12, Math.max(1, rise))) : 0 };
  } else {
    const est = mapped || (levels ? levels * 3.6 : v.height ? v.height * 0.3048 : null);
    rec.height = est ? { eave: r2(est), ridge: r2(est), source: mapped ? 'osm height tag' : levels ? 'storeys x 3.6 m' : 'VGIN BLDGHEIGHT (ft)', confidence: 'estimated' }
      : { eave: null, ridge: null, source: 'none', confidence: 'unverified' };
    if (!est) rec.flags.push('UNVERIFIED: no height in any source');
    rec.roof = { shape: rec.osm?.['roof:shape'] || 'flat', rise: 0 };
    if (est) rec.flags.push('height estimated (no lidar returns)');
  }
  rec.floors = levels;
  // roof material from the UVA basemap's roof layers (appearance only)
  const rm = roofs.filter((r) => overlaps(r.bb, b.bb) && fracInside(r.rings, b.rings) > 0.5);
  if (rm.length) { const by = {}; for (const r of rm) by[r.kind] = (by[r.kind] || 0) + polyArea(r.rings); rec.roof.material = Object.entries(by).sort((p, q) => q[1] - p[1])[0][0]; }
  rec.archetype = archetype(rec);
  const doc = DOCUMENTED_ROOF[b.num];
  if (doc && rec.height.confidence === 'measured') {
    const ridge = rec.height.ridge;
    rec.height.eave = r2(ridge - doc.rise);
    rec.height.source += ' + HABS roof';
    rec.roof = { ...rec.roof, shape: doc.shape, rise: doc.rise, pitch: doc.pitch, ...(doc.ridge && { ridge: doc.ridge }), documented: doc.src };
    if (doc.peak && Math.abs(doc.peak - ridge) > 0.5) rec.flags.push(`HABS peak ${doc.peak} m vs lidar ridge ${ridge} m`);
  }
  buildings.push(rec);
}

// Canopy over a one-storey dormitory row reads as a tall ridge. Rather than the geometric
// maximum, such a part takes the median rise measured on the clean parts of the same row
// type (Lawn rooms / Range rooms, east and west pooled: they are built alike).
{
  const rowOf = (r) => (r.archetype === 'jeffersonian-range' ? (/Lawn/i.test(r.name) ? 'lawn' : /Range/i.test(r.name) ? 'range' : null) : null);
  const median = (a) => { const s = [...a].sort((p, q) => p - q); return s.length ? s[Math.floor(s.length / 2)] : null; };
  for (const row of ['lawn', 'range']) {
    const parts = buildings.filter((r) => rowOf(r) === row && r.height.confidence === 'measured');
    const clean = parts.filter((r) => !r._canopy && r._rise > 0.3).map((r) => r._rise);
    const med = median(clean);
    if (med == null) continue;
    for (const r of parts.filter((q) => q._canopy)) {
      r.height.ridge = r2(r.height.eave + med);
      r.roof.rise = r2(med);
      if (r.roof.shape === 'flat') r.roof.shape = 'hipped';
      r.flags.push(`canopy-contaminated ridge replaced by the ${row}-row median rise ${r2(med)} m (${clean.length} clean parts)`);
    }
  }
  for (const r of buildings) { delete r._canopy; delete r._rise; }
}

// Ground surfaces (appearance, so documented): HALS VA-63 (LoC va2269) describes the paving.
// Where UVA's path survey gives a material it still wins; these defaults fill the rest.
// Garden bands are derived from the building rows (behind the Lawn rooms, in front of
// the Ranges), never drawn by hand.
const HALS = 'HALS VA-63 (LoC va2269)';
const surfaces = (() => {
  const lawnRow = buildings.filter((r) => /Lawn/i.test(r.name) && /jeffersonian-(range|pavilion)/.test(r.archetype));
  const rangeRow = buildings.filter((r) => /Range|Hotel/i.test(r.name) && /jeffersonian-(range|hotel)/.test(r.archetype));
  if (!lawnRow.length || !rangeRow.length) return null;
  // Lawn frame: axis along the rows' mean orientation, centred on the Lawn rooms
  const th = (lawnRow.reduce((a, r) => a + r.footprint.orientation, 0) / lawnRow.length) * Math.PI / 180;
  let ux = Math.sin(th), uz = -Math.cos(th); // orientation is degrees clockwise from north
  const cx = lawnRow.reduce((a, r) => a + r.footprint.centroid[0], 0) / lawnRow.length;
  const cz = lawnRow.reduce((a, r) => a + r.footprint.centroid[1], 0) / lawnRow.length;
  const sd = (x, z) => [(x - cx) * ux + (z - cz) * uz, -(x - cx) * uz + (z - cz) * ux];
  const verts = (rows) => rows.flatMap((r) => r.footprint.rings.flatMap((g) => g.flatMap((_, i) => (i % 2 ? [] : [sd(g[i], g[i + 1])]))));
  const gardens = [];
  for (const side of [-1, 1]) {
    const L = verts(lawnRow.filter((r) => /Lawn Dorm/i.test(r.name) && Math.sign(sd(...r.footprint.centroid)[1]) === side));
    const R = verts(rangeRow.filter((r) => Math.sign(sd(...r.footprint.centroid)[1]) === side));
    if (!L.length || !R.length) continue;
    const d0 = Math.max(...L.map((v) => v[1] * side)); // Lawn rooms' back face
    const d1 = Math.min(...R.map((v) => v[1] * side)); // Ranges' inner face
    const s0 = Math.min(...R.map((v) => v[0])), s1 = Math.max(...R.map((v) => v[0]));
    if (!(d1 > d0 + 5)) continue;
    const at = (s, d) => [r2(cx + s * ux - d * side * uz), r2(cz + s * uz + d * side * ux)];
    gardens.push([...at(s0, d0), ...at(s1, d0), ...at(s1, d1), ...at(s0, d1)]);
  }
  return {
    frame: { axis: [Math.round(ux * 1e4) / 1e4, Math.round(uz * 1e4) / 1e4], centre: [r2(cx), r2(cz)] },
    walks: { material: 'brick', bond: 'herringbone', border: 'brick-on-edge', within: 'boundary',
      src: `${HALS} p.299: "Walks are paved with brick laid in a herringbone pattern with bricks set on edge along either side as borders. This is the standard pattern used campus-wide as well as under the colonnade."` },
    colonnade: { bond: 'herringbone', outerBand: 'brick set flat, banded, 6-8 bricks wide', beyondColumn: 0.41,
      src: `${HALS} p.299: herringbone "extends about 16\\" beyond the base of each column at the Lawn edge"; "the outside edge of the colonnade paving is paved with brick set flat in banded pattern six to eight bricks wide"` },
    gardens: { material: 'gravel', border: 'brick', rings: gardens,
      src: `${HALS} p.303: "In most areas, garden paths are compacted gravel with brick borders"; p.208: crushed gravel, or "honeystone"` },
    alleys: { material: 'chip-seal', within: 'gardens',
      src: `${HALS} p.207: alley paving "appears to be asphalt with a light-colored stone chip seal surface that gives a gravel appearance"` },
  };
})();

function archetype(r) {
  const n = r.name || '';
  if (/^Rotunda|The Rotunda/i.test(n)) return 'landmark-rotunda';
  if (/Pavilion\s+[IVX]+/i.test(n)) return 'jeffersonian-pavilion';
  if (/Hotel\s+[A-F]\b/i.test(n)) return 'jeffersonian-hotel';
  if (/Range|Lawn Room|Dormitor|^(East|West) Lawn|^(East|West) Range/i.test(n)) return 'jeffersonian-range';
  if (/Garden Wall|Serpentine/i.test(n)) return 'serpentine-wall';
  const y = r.year || 0;
  if (y && y < 1900) return 'classical-brick';
  if (y && y < 1960) return 'georgian-revival';
  return 'modern-academic';
}

// source features in area that the official inventory does not have
const orphans = {};
for (const [key, S] of Object.entries(SOURCES)) {
  orphans[key] = S.map((s, i) => [s, i]).filter(([s, i]) => !used[key].has(i)).filter(([s]) => { const [x, z] = centroid(s.rings); return inArea(x, z); })
    .map(([s]) => ({ area: r2(polyArea(s.rings)), centroid: centroid(s.rings).map(r2), id: s.id || null, name: s.tags?.name || null }))
    .filter((o) => o.area > 6);
}

// registration: median offset of each source against the official footprints (good matches only)
const median = (a) => { const s = [...a].sort((p, q) => p - q); return s.length ? s[Math.floor(s.length / 2)] : null; };
const reg = {};
for (const key of Object.keys(SOURCES)) {
  const good = buildings.map((b) => b.checks[key]).filter((c) => c?.match && c.iou > 0.7);
  reg[key] = { n: good.length, dx: r2(median(good.map((c) => c.dx))), dz: r2(median(good.map((c) => c.dz))), iou: r2(median(good.map((c) => c.iou))) };
}

const structures = (() => {
  const file = 'buildings/uva_ges_basemap/Structures.geojson';
  if (!existsSync(new URL(file, dir))) return [];
  const all = read(file).features.flatMap((f) => polysOf(f.geometry)).map((rings) => shiftRings(rings, REG.sx, REG.sz));
  const kept = [];
  for (const rings of all.sort((a, b) => polyArea(b) - polyArea(a))) {
    const [x, z] = centroid(rings);
    if (!inArea(x, z) || polyArea(rings) < 4) continue;
    if (kept.some((k) => fracInside(rings, k.rings) > 0.8 || Math.hypot(centroid(k.rings)[0] - x, centroid(k.rings)[1] - z) < 3)) continue;
    kept.push({ rings });
  }
  return kept.map((s, i) => {
    const p = s.rings[0];
    let gMax = -Infinity;
    for (let k = 0; k < p.length; k += 2) gMax = Math.max(gMax, lidar ? lidar.ground(p[k], p[k + 1]) : -Infinity);
    const tops = [];
    if (lidar) {
      const bb = bboxOf(s.rings);
      for (let x = Math.floor(bb.x0) + 0.5; x < bb.x1; x += 1) for (let z = Math.floor(bb.z0) + 0.5; z < bb.z1; z += 1) {
        if (!inPoly(x, z, s.rings)) continue;
        const v = lidar.at(x, z);
        if (v && v > gMax + 1.5) tops.push(v - gMax);
      }
    }
    const bins = {};
    for (const t of tops) bins[Math.round(t * 2) / 2] = (bins[Math.round(t * 2) / 2] || 0) + 1;
    const mode = Object.entries(bins).sort((a, b) => b[1] - a[1])[0];
    const top = tops.length >= 4 ? r2(median(tops.filter((t) => Math.abs(t - +mode[0]) <= 0.5))) : null;
    const near = buildings.filter((b) => b.footprint.rings[0].some((v, k) => k % 2 === 0 && Math.hypot(v - centroid(s.rings)[0], b.footprint.rings[0][k + 1] - centroid(s.rings)[1]) < 25)).map((b) => b.id);
    return { id: `ges-structure-${i + 1}`, rings: s.rings, area: r2(polyArea(s.rings)), centroid: centroid(s.rings).map(r2),
      top, topSource: top != null ? 'lidar-2015-dsm, densest 0.5 m height bin above ground (canopy and ground returns through open structures excluded)' : 'none', near,
      src: 'UVA GES basemap Structures layer (VTP_UVABasemap), UVA FM registration shift applied' };
  });
})();

// ---------- write ----------
const out = {
  area, title: cfg.title, generated: new Date().toISOString(),
  crs: { description: 'local tangent plane at the Rotunda (src/geo.js): x = east m, z = south m, y = NAVD88 m. Same transform for every layer.', origin: { lat: 38.0356, lon: -78.5034 } },
  boundary: boundary.map((rings) => rings),
  registration: { applied: { 'uva-fm': REG, vgin: VREG, osm: { sx: 0, sz: 0, note: 'traced from imagery; already on the lidar' } }, residual: reg },
  buildings,
  orphans,
  // outer rings of the cross-check sources (after their registration shift), for the GIS debug view
  surfaces,
  structures,
  crossCheck: Object.fromEntries(Object.entries({ vgin, osm: osmBuildings }).map(([k, S]) => [k, S.filter((x) => { const [a, b] = centroid(x.rings); return inArea(a, b); }).map((x) => x.rings[0])])),
};
mkdirSync(new URL('../public/data/areas/', import.meta.url), { recursive: true });
writeFileSync(new URL(`../public/data/areas/${area}.json`, import.meta.url), JSON.stringify(out));

// ---------- report ----------
const md = [];
md.push(`# Geographic validation: ${cfg.title}`, '', `Generated ${out.generated}. Area = UVA FM "UNESCO Boundary" polygon. Footprint authority = UVA FM University Facilities.`, '');
md.push('## Datum registration', '', `UVA FM / GES footprints are NAD83-based; reprojected without a datum transform they sit off the 2015 lidar. Measured by lidar edge contrast and applied as ONE global shift (no per-building moves): UVA FM x ${REG.sx} m, z ${REG.sz} m (contrast ${REG.zero} -> ${REG.score}, ${REG.samples} edge samples); VGIN x ${VREG.sx} m, z ${VREG.sz} m.`, '');
md.push('## Residual registration after the shift (median centroid shift vs official footprints, IoU > 0.7)', '', '| source | matches | dx east m | dz south m | median IoU |', '|---|---|---|---|---|');
for (const [k, v] of Object.entries(reg)) md.push(`| ${k} | ${v.n} | ${v.dx} | ${v.dz} | ${v.iou} |`);
md.push('', `## Buildings (${buildings.length})`, '', '| id | name | yr | area m² | holes | GES IoU / shift | VGIN IoU / dAngle | OSM IoU | eave / ridge m | height source | archetype | flags |', '|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const b of buildings.sort((p, q) => (p.name || '').localeCompare(q.name || ''))) {
  const c = b.checks, f = (x, extra) => (x?.match ? `${x.iou}${extra != null ? ` / ${extra}` : ''}` : '—');
  md.push(`| ${b.id} | ${b.name} | ${b.year ?? ''} | ${b.footprint.area} | ${b.footprint.holes} | ${f(c.ges, c.ges?.dCentroid)} | ${f(c.vgin, c.vgin?.dAngle)} | ${f(c.osm)} | ${b.height.eave ?? '?'} / ${b.height.ridge ?? '?'} | ${b.height.source} (${b.height.confidence}) | ${b.archetype} | ${b.flags.join('; ')} |`);
}
md.push('', '## Features in other sources but not in the official inventory', '');
for (const [k, list] of Object.entries(orphans)) {
  md.push(`### ${k} (${list.length})`, '');
  for (const o of list.sort((p, q) => q.area - p.area)) md.push(`- ${o.area} m² at (${o.centroid.join(', ')})${o.name ? ` "${o.name}"` : ''}${o.id ? ` ${o.id}` : ''}`);
  md.push('');
}
md.push('These are reported, not added: garden pavilions, sheds and walls missing from the facility list need a decision (or a better source) before they are built.');
mkdirSync(new URL('../reports/', import.meta.url), { recursive: true });
writeFileSync(new URL(`../reports/${area}-validation.md`, import.meta.url), md.join('\n') + '\n');
const fl = buildings.filter((b) => b.flags.length).length;
console.log(`${area}: ${buildings.length} buildings (${fl} flagged), registration ${JSON.stringify(reg)}`);
console.log(`orphans: ${Object.entries(orphans).map(([k, v]) => `${k} ${v.length}`).join(', ')}`);
