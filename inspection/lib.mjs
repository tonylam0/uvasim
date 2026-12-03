import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { project } from '../src/geo.js';

export const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const INSPECT = fileURLToPath(new URL('./', import.meta.url));
export const p = (...parts) => [ROOT.replace(/\/$/, ''), ...parts].join('/');

export const paths = {
  area: (area) => p('public/data/areas', `${area}.json`),
  world: () => p('public/data/uva-world.json'),
  sourceDir: (area) => p('uva-source-data', area),
  plan: (area) => p('inspection/plans', `${area}.json`),
  manualPlan: (area) => p('inspection/plans', `${area}.manual.json`),
  references: (area) => p('inspection/references', `${area}.json`),
  ledgerDir: (area) => p('inspection/ledger', area),
  ledger: (area, id) => p('inspection/ledger', area, `${id}.json`),
  runs: (area) => p('inspection/runs', `${area}.json`),
  captures: (run) => p('inspection/captures', run),
  composites: (run) => p('inspection/composites', run),
  evidence: (area) => p('inspection/evidence', area),
  cache: () => p('inspection/cache/compare.json'),
  report: (area) => p('reports', `${area}-inspection.md`),
  aerialTile: (c, r) => p('reference/tiles', `${c}_${r}-aerial.jpg`),
};

export const readJson = (file, fallback = undefined) => {
  if (!existsSync(file)) {
    if (fallback !== undefined) return fallback;
    throw new Error(`missing ${file}`);
  }
  return JSON.parse(readFileSync(file, 'utf8'));
};

export const writeJson = (file, data, pretty = true) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(data, null, pretty ? 2 : 0) + '\n');
};

export const hash = (value) => createHash('sha1').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex').slice(0, 16);

export const loadArea = (area) => readJson(paths.area(area));

export function geoHash(rec) {
  const { footprint, base, baseMin, height, roof, archetype, floors, structures } = rec;
  return hash({ footprint, base, baseMin, height, roof, archetype, floors, structures });
}

export function pointInRing(x, z, r) {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], zi = r[i + 1], xj = r[j], zj = r[j + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export const inRings = (x, z, rings) => rings.reduce((a, r) => (pointInRing(x, z, r) ? !a : a), false);

export function edgeDist(x, z, r) {
  let best = Infinity;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const ax = r[j], az = r[j + 1], ex = r[i] - ax, ez = r[i + 1] - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1e-9)));
    best = Math.min(best, Math.hypot(ax + ex * t - x, az + ez * t - z));
  }
  return best;
}

export const ringsEdgeDist = (x, z, rings) => Math.min(...rings.map((r) => edgeDist(x, z, r)));

export function bboxOf(rings) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const r of rings) for (let i = 0; i < r.length; i += 2) {
    x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]);
  }
  return { x0, x1, z0, z1 };
}

export function ringSignedArea(r) {
  let a = 0;
  for (let i = 0, m = r.length; i < m; i += 2) {
    const j = (i + 2) % m;
    a += r[i] * r[j + 1] - r[j] * r[i + 1];
  }
  return a / 2;
}

export function loadEntrances(area, areaData) {
  const file = `${paths.sourceDir(area)}/buildings/uva_fm_entrances.geojson`;
  if (!existsSync(file)) return [];
  const shift = areaData.registration?.applied?.['uva-fm'] || { sx: 0, sz: 0 };
  return readJson(file).features.map((f) => {
    const [lon, lat] = f.geometry.coordinates;
    const { x, z } = project(lat, lon);
    return { x: x + shift.sx, z: z + shift.sz, num: f.properties.FacilityNumber, name: f.properties.DoorName, type: f.properties.EntranceType, floor: f.properties.Floor };
  });
}

export const parseArgs = (argv) => {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) out[k] = true;
      else { out[k] = next; i++; }
    } else out._.push(a);
  }
  return out;
};

export const listArg = (v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : null);

export const round = (v, d = 2) => (v == null || Number.isNaN(v) ? null : Math.round(v * 10 ** d) / 10 ** d);

export const LANDMARKS = /^(Rotunda|Pavilion|Hotel|Old Cabell Hall|University Chapel|Brooks Hall)/;
