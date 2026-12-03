import { existsSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { paths, readJson, writeJson, loadArea, geoHash, round, LANDMARKS } from './lib.mjs';
import { buildingReferences, documentedBeyondGeo } from './references.mjs';

export const STATUSES = ['unchecked', 'captured', 'geo-verified', 'referenced', 'reviewed', 'approved'];
export const GEO_TYPES = ['position', 'footprint', 'height', 'proportion', 'roof-shape', 'terrain', 'geo-conflict'];
export const VISUAL_TYPES = ['architecture', 'feature', 'window-door', 'column', 'facade', 'material', 'clipping', 'landscape', 'missing-object', 'style', 'user'];
export const CHECKLIST = ['architecture', 'position', 'materials', 'clipping'];
const SEV = { high: 3, medium: 2, low: 1 };

const parseFlags = (f) => (Array.isArray(f) ? f : typeof f === 'string' ? JSON.parse(f || '[]') : []);

export function loadEntry(area, id) {
  return readJson(paths.ledger(area, id), null);
}

export function saveEntry(area, entry) {
  writeJson(paths.ledger(area, entry.id), entry);
}

export function freshEntry(area, rec) {
  return {
    id: rec.id, name: rec.name, area, num: rec.num,
    geoHash: null, lookHash: null,
    geo: {}, references: [], inspections: [], discrepancies: [], flagNotes: {},
    review: null, approval: null, reopened: [], status: 'unchecked',
  };
}

export function syncGeo(area, entry, rec) {
  const flags = parseFlags(rec.flags);
  entry.name = rec.name;
  entry.geo = {
    footprintSource: rec.footprint.source,
    footprintArea: rec.footprint.area,
    centroid: rec.footprint.centroid,
    orientation: rec.footprint.orientation,
    checks: rec.checks,
    flags,
    base: rec.base,
    height: rec.height,
    roof: rec.roof,
    archetype: rec.archetype,
    year: rec.year,
  };
  entry.references = buildingReferences(area, rec);
  entry.currentGeoHash = geoHash(rec);
  return entry;
}

export function computeStatus(entry, planInfo) {
  const reasons = [];
  const last = entry.inspections.at(-1);
  const hashesOk = last && last.geoHash === entry.currentGeoHash && (!entry.currentLookHash || last.lookHash === entry.currentLookHash);
  const planned = planInfo?.expected || [];
  const captured = new Set((last?.cameras || []));
  const missing = planned.filter((id) => !captured.has(id));
  const rung = [];
  rung[1] = !!(hashesOk && missing.length === 0);
  if (!last) reasons.push('never inspected');
  else if (!hashesOk) reasons.push('geometry or record changed since the last inspection');
  else if (missing.length) reasons.push(`${missing.length} planned cameras not captured`);
  const g = entry.geo;
  const unexplained = (g.flags || []).filter((f) => !entry.flagNotes?.[f]);
  const heightOk = ['measured', 'documented'].includes(g.height?.confidence);
  rung[2] = g.footprintSource === 'uva-fm-facilities' && unexplained.length === 0 && heightOk;
  if (g.footprintSource !== 'uva-fm-facilities') reasons.push(`footprint source ${g.footprintSource}`);
  if (unexplained.length) reasons.push(`${unexplained.length} pipeline flag(s) unexplained`);
  if (!heightOk) reasons.push(`height ${g.height?.confidence || 'missing'}`);
  const m = last?.metrics || {};
  const docRefs = documentedBeyondGeo(entry.references);
  rung[3] = !!(m.ortho && !m.ortho.error && m.height && !m.height.error && docRefs >= 1);
  if (!m.ortho || m.ortho.error) reasons.push('no aerial comparison');
  if (!m.height || m.height.error) reasons.push('no DSM comparison');
  if (docRefs < 1) reasons.push('no documented reference beyond aerial/DSM/GIS');
  const openHigh = entry.discrepancies.filter((d) => d.status === 'open' && d.severity === 'high').length;
  const useful = last?.useful ?? 0;
  const reviewOk = entry.review && entry.review.geoHash === entry.currentGeoHash && entry.review.lookHash === (entry.currentLookHash ?? entry.review.lookHash);
  const reopenedAfter = entry.reopened.some((r) => !r.resolved);
  const cl = m.clipping;
  const clipFound = cl && (cl.zFighting > 0 || cl.treeClip > 0 || cl.spill > 0);
  const clipLogged = entry.discrepancies.some((d) => d.type === 'clipping');
  const nearGround = (m.ground?.zones || []).filter((z) => z.dFocus <= 8);
  const groundFound = nearGround.length > 0;
  const groundLogged = entry.discrepancies.some((d) => d.type === 'material' || d.type === 'landscape');
  const wallFound = !!m.walls?.mismatch;
  const wallLogged = entry.discrepancies.some((d) => d.type === 'material');
  const checklist = entry.review?.checklist || {};
  const unchecked = CHECKLIST.filter((k) => !checklist[k]);
  const failing = CHECKLIST.filter((k) => checklist[k] === 'issue');
  rung[4] = !!(reviewOk && openHigh === 0 && useful >= 6 && !reopenedAfter && !unchecked.length && !failing.length && (!clipFound || clipLogged) && (!groundFound || groundLogged) && (!wallFound || wallLogged));
  if (!reviewOk) reasons.push('not reviewed at the current geometry');
  else {
    if (unchecked.length) reasons.push(`review missing a verdict on ${unchecked.join(', ')}`);
    if (failing.length) reasons.push(`review found issues in ${failing.join(', ')}`);
  }
  if (clipFound && !clipLogged) reasons.push(`automatic clipping check: ${cl.zFighting} z-fighting, ${cl.treeClip} tree crowns through walls/roof, ${cl.spill} m outside footprint (record a clipping discrepancy)`);
  if (groundFound && !groundLogged) reasons.push(`automatic ground check: ${nearGround.map((z) => `${z.game} where the aerial shows ${z.aerial} (${z.area} m² at ${z.x}, ${z.z})`).slice(0, 3).join('; ')} (record a material or landscape discrepancy)`);
  if (wallFound && !wallLogged) reasons.push(`automatic wall check: walls mostly ${m.walls.dominant}, documented ${m.walls.expected} (${m.walls.source}) (record a material discrepancy)`);
  if (openHigh) reasons.push(`${openHigh} high-severity discrepancy open`);
  if (useful < 6) reasons.push(`${useful} useful viewpoints (< 6)`);
  if (reopenedAfter) reasons.push('reopened by the user');
  const apprOk = entry.approval && entry.approval.geoHash === entry.currentGeoHash && entry.approval.lookHash === (entry.currentLookHash ?? entry.approval.lookHash);
  rung[5] = !!(apprOk && !reopenedAfter);
  let status = 'unchecked';
  for (let i = 1; i <= 5; i++) { if (!rung[i]) break; status = STATUSES[i]; }
  return { status, reasons };
}

export function expectedCameras(plan, id) {
  return plan.cameras.filter((c) => c.targets.includes(id) && !c.occluded && c.kind !== 'manual' && c.kind !== 'route').map((c) => c.id);
}

export function refreshAll(area) {
  const areaData = loadArea(area);
  const plan = readJson(paths.plan(area), { cameras: [] });
  const out = [];
  for (const rec of areaData.buildings) {
    const entry = loadEntry(area, rec.id) || freshEntry(area, rec);
    syncGeo(area, entry, rec);
    const { status, reasons } = computeStatus(entry, { expected: expectedCameras(plan, rec.id) });
    entry.status = status;
    entry.statusReasons = reasons;
    saveEntry(area, entry);
    out.push(entry);
  }
  return out;
}

export function applyRun(area, run, results, hashes, meta = {}) {
  const areaData = loadArea(area);
  const plan = readJson(paths.plan(area), { cameras: [] });
  for (const rec of areaData.buildings) {
    const r = results[rec.id];
    const entry = loadEntry(area, rec.id) || freshEntry(area, rec);
    syncGeo(area, entry, rec);
    if (hashes?.[rec.id]) entry.currentLookHash = hashes[rec.id].lookHash;
    if (r) {
      const prev = entry.inspections.at(-1);
      const sameHashes = prev && prev.geoHash === entry.currentGeoHash && prev.lookHash === entry.currentLookHash;
      const cams = new Set([...(sameHashes ? prev.cameras : []), ...r.cameras]);
      entry.inspections.push({
        run, commit: meta.commit || null, date: new Date().toISOString(),
        geoHash: entry.currentGeoHash, lookHash: entry.currentLookHash ?? null,
        cameras: [...cams].sort(), useful: r.useful, occluded: r.occluded,
        metrics: { ...(sameHashes ? prev.metrics : {}), ...r.metrics },
        composites: { ...(sameHashes ? prev.composites : {}), ...r.composites },
        captureRuns: { ...(sameHashes ? prev.captureRuns : {}), ...Object.fromEntries(r.cameras.map((c) => [c, run])) },
      });
      if (entry.inspections.length > 30) entry.inspections.splice(0, entry.inspections.length - 30);
      entry.geoHash = entry.currentGeoHash;
      entry.lookHash = entry.currentLookHash ?? null;
    }
    const { status, reasons } = computeStatus(entry, { expected: expectedCameras(plan, rec.id) });
    entry.status = status;
    entry.statusReasons = reasons;
    saveEntry(area, entry);
  }
  const runs = readJson(paths.runs(area), []);
  runs.push({ run, date: new Date().toISOString(), commit: meta.commit || null, cameras: meta.cameras || 0, buildings: Object.keys(results).length, options: meta.options || {} });
  writeJson(paths.runs(area), runs.slice(-100));
}

export function priority(entry) {
  const open = entry.discrepancies.filter((d) => d.status === 'open' || d.status === 'investigate');
  const sev = open.reduce((a, d) => a + (SEV[d.severity] || 0), 0);
  const reopened = entry.reopened.some((r) => !r.resolved) ? 1000 : 0;
  const landmark = LANDMARKS.test(entry.name || '') ? 6 : 0;
  const refs = documentedBeyondGeo(entry.references);
  const poverty = refs === 0 ? 4 : refs < 3 ? 2 : 0;
  const changed = entry.currentLookHash && entry.lookHash && entry.currentLookHash !== entry.lookHash ? 5 : 0;
  const lowConf = (entry.geo.flags || []).length * 2 + (entry.geo.height?.confidence === 'measured' || entry.geo.height?.confidence === 'documented' ? 0 : 4);
  const m = entry.inspections.at(-1)?.metrics || {};
  const metricPain = (m.height?.p90Abs ? Math.min(6, m.height.p90Abs * 2) : 0) + (m.ortho?.f1 != null ? Math.max(0, (0.6 - m.ortho.f1) * 10) : 0) + (m.clipping ? Math.min(4, m.clipping.zFighting * 0.2 + m.clipping.treeClip + (m.clipping.spill > 0 ? 1 : 0)) : 0) + (m.ortho?.roofColour?.familyMatch === false ? 2 : 0) + Math.min(4, (m.ground?.zones || []).filter((z) => z.dFocus <= 8).reduce((a, z) => a + z.area, 0) / 15) + (m.walls?.mismatch ? 3 : 0);
  const done = entry.status === 'approved' ? -50 : 0;
  return round(reopened + sev * 4 + landmark + poverty + changed + lowConf + metricPain + done, 1);
}

export function reopen(area, id, note) {
  const entry = loadEntry(area, id);
  if (!entry) return { error: 'unknown building' };
  const date = new Date().toISOString();
  entry.reopened.push({ by: 'user', date, note: note || '', resolved: false });
  entry.discrepancies.push({ id: `d${entry.discrepancies.length + 1}`, class: 'visual', type: 'user', severity: 'high', description: note || 'reopened by the user', status: 'open', opened: date, by: 'user', evidence: {} });
  saveEntry(area, entry);
  return { ok: true };
}

export function ledgerSummary(area) {
  const dir = paths.ledgerDir(area);
  const entries = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => readJson(`${dir}/${f}`)) : [];
  const plan = readJson(paths.plan(area), { cameras: [], coverage: null, buildings: {} });
  const manual = readJson(paths.manualPlan(area), { cameras: [] }).cameras;
  const areaData = existsSync(paths.area(area)) ? loadArea(area) : null;
  return {
    area,
    generated: new Date().toISOString(),
    boundary: areaData?.boundary || [],
    footprints: Object.fromEntries((areaData?.buildings || []).map((b) => [b.id, b.footprint.rings])),
    coverage: plan.coverage,
    cameras: [...plan.cameras.filter((c) => c.kind !== 'manual'), ...manual].map(({ id, kind, targets, pos, look, fov, w, h, occluded, ortho }) => ({ id, kind, targets, pos, look, fov, w, h, occluded: occluded || null, ortho: !!ortho })),
    runs: readJson(paths.runs(area), []),
    buildings: entries.map((e) => ({ ...e, priority: priority(e) })).sort((a, b) => b.priority - a.priority),
  };
}

export function writeReport(area) {
  const s = ledgerSummary(area);
  const L = [];
  L.push(`# Visual inspection: ${area}`, '');
  L.push(`Generated ${s.generated}. Last run: ${s.runs.at(-1)?.run || 'none'}. Ledger: \`inspection/ledger/${area}/\`. Dashboard: \`npm run dev\`, then /inspect.html.`, '');
  const counts = Object.fromEntries(STATUSES.map((k) => [k, 0]));
  for (const b of s.buildings) counts[b.status]++;
  L.push('## Status', '', STATUSES.map((k) => `${k}: ${counts[k]}`).join(' · '), '');
  if (s.coverage) L.push(`Coverage: ${s.coverage.coveredByTwo}/${s.coverage.areaCells} area cells (${s.coverage.cell} m) inside at least two non-occluded camera wedges.`, '');
  L.push('## Buildings (priority order)', '');
  L.push('| id | name | status | prio | useful views | ortho P / R / F1 | best offset E,S m | canopy | height med / p90 m | >1 m | shape | roof colour game / aerial | clipping z / tree / spill | ground mismatch m² (near) | walls game / documented | open (H/M/L) | blocking |');
  L.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const b of s.buildings) {
    const last = b.inspections.at(-1) || {};
    const o = last.metrics?.ortho || {}, h = last.metrics?.height || {}, c = last.metrics?.clipping;
    const open = ['high', 'medium', 'low'].map((sv) => b.discrepancies.filter((d) => (d.status === 'open' || d.status === 'investigate') && d.severity === sv).length).join('/');
    L.push(`| ${b.id} | ${b.name} | ${b.status} | ${b.priority} | ${last.useful ?? '—'} | ${o.error ? 'err' : `${o.precision ?? '—'} / ${o.recall ?? '—'} / ${o.f1 ?? '—'}`} | ${o.bestOffset ? `${o.bestOffset.east}, ${o.bestOffset.south}` : '—'} | ${o.canopyBand ?? '—'} | ${h.error ? 'err' : `${h.medianDiff ?? '—'} / ${h.p90Abs ?? '—'}`} | ${h.beyond1m ?? '—'} | ${h.roofShapeSuspect ? 'suspect' : h.shapeResidualP90 ?? '—'} | ${o.roofColour?.game ? `${o.roofColour.game.name} / ${o.roofColour.aerial.name}${o.roofColour.familyMatch ? '' : ' ≠'}` : '—'} | ${c ? `${c.zFighting} / ${c.treeClip} / ${c.spill}` : '—'} | ${last.metrics?.ground ? `${last.metrics.ground.mismatchArea} (${(last.metrics.ground.zones || []).filter((z) => z.dFocus <= 8).reduce((a, z) => a + z.area, 0)})` : '—'} | ${last.metrics?.walls?.dominant ? `${last.metrics.walls.dominant} / ${last.metrics.walls.expected ?? '?'}${last.metrics.walls.mismatch ? ' ≠' : ''}` : '—'} | ${open} | ${(b.statusReasons || []).slice(0, 2).join('; ')} |`);
  }
  L.push('', '## Open discrepancies', '');
  for (const b of s.buildings) for (const d of b.discrepancies.filter((x) => x.status !== 'fixed' && x.status !== 'wontfix'))
    L.push(`- **${b.name}** (${b.id}) ${d.id} [${d.severity}, ${d.class}/${d.type}, ${d.status}]: ${d.description}`);
  L.push('', 'Geography is never changed to match a picture: a `geo-conflict` is investigated against the sources, not fixed in the model.');
  mkdirSync(paths.report(area).replace(/\/[^/]+$/, ''), { recursive: true });
  writeFileSync(paths.report(area), L.join('\n') + '\n');
}
