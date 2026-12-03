import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { paths, readJson, writeJson, loadArea, hash, p } from '../lib.mjs';
import { compareOrtho } from './ortho.mjs';
import { compareHeight } from './height.mjs';
import { compareGround } from './ground.mjs';
import { contactSheet } from './sheet.mjs';
import { aerialVersion } from './aerial.mjs';

const VERSION = 'compare-v1';
export const safeId = (id) => id.replace(/[^A-Za-z0-9._-]+/g, '__');

export function loadRunCaptures(run) {
  const dir = paths.captures(run);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.json') && !f.startsWith('_')).map((f) => {
    const meta = readJson(`${dir}/${f}`);
    return { ...meta, file: `${dir}/${f.replace(/\.json$/, '')}.${meta.ext}` };
  });
}

export function compareRun(area, run, { log = console.log } = {}) {
  const areaData = loadArea(area);
  const caps = loadRunCaptures(run);
  const manual = loadRunCaptures('manual');
  const cache = readJson(paths.cache(), {});
  const dsmFile = p('data/lidar-dsm.bin.gz');
  const dsmV = existsSync(dsmFile) ? statSync(dsmFile).mtimeMs : 'none';
  const results = {};
  const byB = new Map();
  for (const c of caps) for (const t of c.camera.targets) {
    if (!byB.has(t)) byB.set(t, []);
    byB.get(t).push(c);
  }
  const outDir = paths.composites(run);
  const hashesFile = `${paths.captures(run)}/_hashes.json`;
  const checks = existsSync(hashesFile) ? readJson(hashesFile).checks || {} : {};
  const footprints = areaData.buildings.flatMap((b) => b.footprint.rings);
  const footprintsHash = hash(footprints);
  let n = 0;
  for (const rec of areaData.buildings) {
    const list = byB.get(rec.id);
    if (!list) continue;
    n++;
    const r = { cameras: list.map((c) => c.camera.id), metrics: {}, composites: {}, useful: 0, occluded: 0 };
    const ck = checks[rec.id];
    if (ck?.walls) r.metrics.walls = ck.walls;
    if (ck) r.metrics.clipping = { zFighting: ck.zFighting.count, zSamples: ck.zFighting.samples, treeClip: ck.treeClip.count, treeWorst: ck.treeClip.worst, treeSamples: ck.treeClip.samples, spill: ck.spill?.outside ?? 0, spillAt: ck.spill?.at ?? null, note: 'z-fighting: coplanar overlapping faces of different colour (planes within 5 mm, colour difference > 0.12); treeClip: crowns entering walls or roof by > 1 m; spill: factory geometry outside the footprint beyond 0.2 m' };
    const persp = list.filter((c) => !c.camera.ortho);
    r.useful = persp.filter((c) => !c.camera.occluded).length;
    r.occluded = persp.filter((c) => c.camera.occluded).length;
    const ortho = list.find((c) => c.camera.kind === 'ortho');
    const height = list.find((c) => c.camera.kind === 'height');
    const rings = rec.footprint.rings;
    if (ortho) {
      const key = hash([VERSION, 'ortho', hash(readFileSync(ortho.file)), aerialVersion(ortho.camera.ortho), rings]);
      const hit = cache[key];
      if (hit && existsSync(hit.composite)) Object.assign(r, { metrics: { ...r.metrics, ortho: hit.metrics }, composites: { ...r.composites, ortho: hit.composite } });
      else {
        const res = compareOrtho({ capture: ortho.file, camera: ortho.camera, rings, out: `${outDir}/${safeId(rec.id)}-ortho.png` });
        r.metrics.ortho = res.error ? { error: res.error } : res.metrics;
        if (res.composite) { r.composites.ortho = res.composite; cache[key] = { metrics: res.metrics, composite: res.composite }; }
      }
    }
    if (height) {
      const key = hash([VERSION, 'height', hash(readFileSync(height.file)), ortho ? hash(readFileSync(ortho.file)) : null, dsmV, aerialVersion(height.camera.ortho), rings]);
      const hit = cache[key];
      if (hit && existsSync(hit.composite)) Object.assign(r, { metrics: { ...r.metrics, height: hit.metrics }, composites: { ...r.composites, height: hit.composite } });
      else {
        const res = compareHeight({ capture: height.file, camera: height.camera, rings, record: rec, orthoCapture: ortho?.file, out: `${outDir}/${safeId(rec.id)}-height.png` });
        r.metrics.height = res.error ? { error: res.error } : res.metrics;
        if (res.composite) { r.composites.height = res.composite; cache[key] = { metrics: res.metrics, composite: res.composite }; }
      }
    }
    if (ortho) {
      const key = hash([VERSION, 'ground-v1', hash(readFileSync(ortho.file)), height ? hash(readFileSync(height.file)) : null, dsmV, aerialVersion(ortho.camera.ortho), footprintsHash]);
      const hit = cache[key];
      if (hit && existsSync(hit.composite)) Object.assign(r, { metrics: { ...r.metrics, ground: hit.metrics }, composites: { ...r.composites, ground: hit.composite } });
      else {
        const res = compareGround({ capture: ortho.file, camera: ortho.camera, heightCapture: height?.file, heightCamera: height?.camera, footprints, focus: rings, out: `${outDir}/${safeId(rec.id)}-ground.png` });
        r.metrics.ground = res.error ? { error: res.error } : res.metrics;
        if (res.composite) { r.composites.ground = res.composite; cache[key] = { metrics: res.metrics, composite: res.composite }; }
      }
    }
    const sheetItems = [...persp, ...manual.filter((m) => m.camera.targets.includes(rec.id))];
    if (sheetItems.length) r.composites.sheet = contactSheet({ items: sheetItems, title: `${rec.name}  ${rec.id}  RUN ${run}`, out: `${outDir}/${safeId(rec.id)}-sheet.png` });
    r.captures = Object.fromEntries(list.map((c) => [c.camera.id, c.file]));
    results[rec.id] = r;
    const o = r.metrics.ortho, h = r.metrics.height;
    const cl = r.metrics.clipping;
    log(`  ${rec.id.padEnd(16)} ${String(rec.name).slice(0, 28).padEnd(28)} ortho F1 ${o?.f1 ?? o?.error ?? '—'}  height p90 ${h?.p90Abs ?? h?.error ?? '—'}${h?.roofShapeSuspect ? ' (roof shape suspect)' : ''}  roof ${o?.roofColour?.game?.name ?? '?'}/${o?.roofColour?.aerial?.name ?? '?'}${cl ? `  clip z${cl.zFighting} t${cl.treeClip} s${cl.spill}` : ''}  ground ${r.metrics.ground?.mismatchArea ?? '—'} m2${r.metrics.walls?.mismatch ? `  walls ${r.metrics.walls.dominant}≠${r.metrics.walls.expected}` : ''}`);
  }
  writeJson(paths.cache(), cache, false);
  log(`compared ${n} buildings`);
  return results;
}
